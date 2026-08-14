import type {
  RuntimeSegment,
  DowntimeSegment,
  StoppageSegment,
  ProduceCountBucket,
  CycleTimeBucket,
} from "../types";
import { overlapMinutes, formatIstHHMM, parseUtc } from "./time";

export interface HourBucket {
  index: number;
  startMs: number;
  endMs: number; // clipped to the shift window's end for the last bucket
  label: string; // "HH:MM - HH:MM" IST

  total: number;
  pass: number;
  fail: number;

  runtimeMin: number;
  unplannedProductionMin: number;
  stoppageMin: number;
  unknownDowntimeMin: number;

  idealCycleTimeSec: number | null;
  actualCycleTimeSec: number | null;
}

/**
 * Build the hour-column grid for the table + chart axis ticks.
 *
 * Buckets are anchored to the *shift's start* (fromMs), not the clock hour —
 * this matches the target screenshots, where an 08:30-start shift produces
 * columns "08:30-09:30", "09:30-10:30", ..., with the final column clipped
 * short if the shift's duration isn't a whole number of hours. The written
 * spec's clock-hour example (08:00-09:00) and the screenshots disagree here;
 * we followed the screenshots per the assignment's own tie-break rule.
 *
 * Anchoring in UTC epoch-ms (rather than walking IST wall-clock fields) also
 * means the same "which bucket does this UTC timestamp fall into" question —
 * needed to match produce_counts and cycle-time rows below — is a single
 * integer division, with no DST/offset edge cases to worry about.
 */
export function buildHourBuckets(fromMs: number, toMs: number): HourBucket[] {
  const buckets: HourBucket[] = [];
  const HOUR_MS = 3_600_000;
  let cursor = fromMs;
  let index = 0;
  while (cursor < toMs) {
    const bucketEnd = Math.min(cursor + HOUR_MS, toMs);
    buckets.push({
      index,
      startMs: cursor,
      endMs: bucketEnd,
      label: `${formatIstHHMM(cursor)} - ${formatIstHHMM(bucketEnd)}`,
      total: 0,
      pass: 0,
      fail: 0,
      runtimeMin: 0,
      unplannedProductionMin: 0,
      stoppageMin: 0,
      unknownDowntimeMin: 0,
      idealCycleTimeSec: null,
      actualCycleTimeSec: null,
    });
    cursor += HOUR_MS;
    index += 1;
  }
  return buckets;
}

/** Which hour bucket (by index) a given UTC-ms timestamp falls in, or null if outside the window. */
function bucketIndexFor(tsMs: number, fromMs: number, toMs: number): number | null {
  if (tsMs < fromMs || tsMs >= toMs) return null;
  return Math.floor((tsMs - fromMs) / 3_600_000);
}

/**
 * Distribute segment minutes into hour buckets. Handles segments spanning
 * multiple hours by splitting at each bucket boundary (2.4's worked example:
 * 08:33-10:12 -> 27min / 60min / 12min across three buckets). Segments are
 * clipped to the requested window (the backend already tiles/clips them, but
 * we clip defensively too — the light "robustness guard" the spec asks for).
 */
export function addSegmentMinutes(
  buckets: HourBucket[],
  segStartMs: number,
  segEndMs: number,
  kind: "runtime" | "unplanned_production" | "stoppage" | "unknown_downtime"
) {
  for (const b of buckets) {
    const min = overlapMinutes(segStartMs, segEndMs, b.startMs, b.endMs);
    if (min <= 0) continue;
    switch (kind) {
      case "runtime":
        b.runtimeMin += min;
        break;
      case "unplanned_production":
        b.unplannedProductionMin += min;
        break;
      case "stoppage":
        b.stoppageMin += min;
        break;
      case "unknown_downtime":
        b.unknownDowntimeMin += min;
        break;
    }
  }
}

export function applyRuntimes(buckets: HourBucket[], runtimes: RuntimeSegment[]) {
  for (const r of runtimes) {
    const start = parseUtc(r.start_at);
    const end = parseUtc(r.end_at);
    if (end <= start) continue;
    addSegmentMinutes(buckets, start, end, "runtime");
    if (r.type === "unknown unplanned production") {
      addSegmentMinutes(buckets, start, end, "unplanned_production");
    }
  }
}

export function applyDowntimes(buckets: HourBucket[], downtimes: DowntimeSegment[]) {
  for (const d of downtimes) {
    const start = parseUtc(d.start_at);
    const end = parseUtc(d.end_at);
    if (end <= start) continue;
    if (d.type === "unknown") {
      addSegmentMinutes(buckets, start, end, "unknown_downtime");
    }
  }
}

export function applyStoppages(buckets: HourBucket[], stoppages: StoppageSegment[]) {
  for (const s of stoppages) {
    const start = parseUtc(s.start_at as string);
    const end = parseUtc(s.end_at as string);
    if (end <= start) continue;
    addSegmentMinutes(buckets, start, end, "stoppage");
  }
}

export function applyProduceCounts(
  buckets: HourBucket[],
  produceCounts: ProduceCountBucket[],
  fromMs: number,
  toMs: number
) {
  for (const p of produceCounts) {
    const ts = parseUtc(p.bucket_start);
    const idx = bucketIndexFor(ts, fromMs, toMs);
    if (idx === null || !buckets[idx]) continue;
    buckets[idx].pass += p.ok_count ?? 0;
    buckets[idx].fail += p.ng_count ?? 0;
    buckets[idx].total += (p.ok_count ?? 0) + (p.ng_count ?? 0);
  }
}

export function applyCycleTimes(
  buckets: HourBucket[],
  cycleRows: CycleTimeBucket[],
  fromMs: number,
  toMs: number
) {
  for (const row of cycleRows) {
    const ts = parseUtc(row.bucket_start);
    const idx = bucketIndexFor(ts, fromMs, toMs);
    if (idx === null || !buckets[idx]) continue;
    if (row.ideal_cycle_time_seconds !== null && row.ideal_cycle_time_seconds !== undefined) {
      buckets[idx].idealCycleTimeSec = row.ideal_cycle_time_seconds;
    }
    if (row.actual_cycle_time_seconds !== null && row.actual_cycle_time_seconds !== undefined) {
      buckets[idx].actualCycleTimeSec = row.actual_cycle_time_seconds;
    }
  }
}

/** Zero out buckets that start after "now" (in-progress shift — stay empty, not zero-filled). */
export function clampToNow(buckets: HourBucket[], nowMs: number): HourBucket[] {
  return buckets.map((b) => (b.startMs >= nowMs ? { ...b, __future: true } as HourBucket & { __future: boolean } : b));
}
