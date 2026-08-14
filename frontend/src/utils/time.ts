// The API speaks UTC; the UI speaks IST (Asia/Kolkata, UTC+5:30, no DST — the
// offset is fixed year-round so plain arithmetic is safe and avoids pulling in
// a timezone-database dependency).
//
// Strategy: everything internal (chart geometry, sorting, bucketing math) is
// done in plain epoch milliseconds — timezone-agnostic and fast. We only ever
// convert to "IST wall-clock fields" at the edges: when building the
// from_ts/to_ts request window (IST wall clock -> UTC epoch) and when
// formatting something for display (UTC epoch -> IST wall clock fields).

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** Parse an API ISO-8601 UTC timestamp into epoch milliseconds. */
export function parseUtc(iso: string): number {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`Invalid timestamp: ${iso}`);
  return ms;
}

/**
 * Read an epoch-ms instant as IST wall-clock fields, via a shifted Date whose
 * UTC getters then report the IST-local values. Do not treat the returned
 * Date as a real UTC instant for anything other than reading these fields.
 */
export function toIstFields(epochMs: number): {
  year: number;
  month: number; // 0-indexed
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
} {
  const shifted = new Date(epochMs + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    weekday: shifted.getUTCDay(),
  };
}

/** Build a UTC epoch-ms instant from IST wall-clock fields (inverse of toIstFields). */
export function fromIstFields(
  year: number,
  month: number, // 0-indexed
  day: number,
  hour: number,
  minute: number,
  second = 0
): number {
  return Date.UTC(year, month, day, hour, minute, second) - IST_OFFSET_MS;
}

/** Parse a "YYYY-MM-DD" date string into {year, month(0-idx), day}. */
export function parseDateStr(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y, month: m - 1, day: d };
}

/** Parse an "HH:MM" string into {hour, minute}. */
export function parseHHMM(hhmm: string): { hour: number; minute: number } {
  const [h, m] = hhmm.split(":").map(Number);
  return { hour: h, minute: m };
}

/** Format an epoch-ms instant as an IST "HH:MM" string. */
export function formatIstHHMM(epochMs: number): string {
  const { hour, minute } = toIstFields(epochMs);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Format an epoch-ms instant as an IST "DD Mon, HH:MM:SS" string (for tooltips / labels). */
export function formatIstDateTime(epochMs: number): string {
  const f = toIstFields(epochMs);
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const hh = String(f.hour).padStart(2, "0");
  const mm = String(f.minute).padStart(2, "0");
  const ss = String(f.second).padStart(2, "0");
  return `${f.day} ${months[f.month]}, ${hh}:${mm}:${ss}`;
}

/** Format an epoch-ms instant as an IST "DD Mon" date label. */
export function formatIstDateLabel(epochMs: number): string {
  const f = toIstFields(epochMs);
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${f.day} ${months[f.month]}`;
}

export interface ShiftOption {
  /** Index into the shift's shift_timings array */
  index: number;
  startHHMM: string;
  endHHMM: string;
  crossesMidnight: boolean;
  label: string; // e.g. "08:30 - 19:00"
}

/**
 * Expand a shift's `shift_timings` (a list of IST start times) into the
 * individual shift windows it defines. Per the spec: each entry starts a
 * shift that runs until the next entry; the last entry wraps around to the
 * first, crossing midnight if its start is >= the first entry's start.
 */
export function expandShiftTimings(shiftTimings: string[]): ShiftOption[] {
  if (shiftTimings.length === 0) return [];
  return shiftTimings.map((start, i) => {
    const end = shiftTimings[(i + 1) % shiftTimings.length];
    const crossesMidnight = i === shiftTimings.length - 1 && shiftTimings.length > 1
      ? true
      : compareHHMM(end, start) <= 0;
    return {
      index: i,
      startHHMM: start,
      endHHMM: end,
      crossesMidnight,
      label: `${start} - ${end}`,
    };
  });
}

function compareHHMM(a: string, b: string): number {
  const pa = parseHHMM(a);
  const pb = parseHHMM(b);
  return pa.hour * 60 + pa.minute - (pb.hour * 60 + pb.minute);
}

/**
 * Given a "YYYY-MM-DD" date (the IST calendar date the shift *starts* on) and
 * a shift option, compute the {from_ts, to_ts} UTC ISO window to send to the
 * API.
 */
export function buildShiftWindowUtc(
  dateStr: string,
  shift: ShiftOption
): { fromMs: number; toMs: number; from_ts: string; to_ts: string } {
  const { year, month, day } = parseDateStr(dateStr);
  const { hour: sh, minute: sm } = parseHHMM(shift.startHHMM);
  const { hour: eh, minute: em } = parseHHMM(shift.endHHMM);

  const fromMs = fromIstFields(year, month, day, sh, sm);
  let toMs = fromIstFields(year, month, day, eh, em);
  if (shift.crossesMidnight || toMs <= fromMs) {
    // end time is on the next IST calendar day
    toMs = fromIstFields(year, month, day + 1, eh, em);
  }

  return {
    fromMs,
    toMs,
    from_ts: new Date(fromMs).toISOString(),
    to_ts: new Date(toMs).toISOString(),
  };
}

/** Clamp an hour bucket's [bucketStart, bucketEnd) to a segment's [start, end), returning overlap minutes. */
export function overlapMinutes(segStart: number, segEnd: number, bucketStart: number, bucketEnd: number): number {
  const start = Math.max(segStart, bucketStart);
  const end = Math.min(segEnd, bucketEnd);
  if (end <= start) return 0;
  return (end - start) / 60000;
}
