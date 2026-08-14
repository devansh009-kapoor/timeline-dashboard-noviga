import type { ChartBand, DowntimeSegment, RuntimeSegment, StoppageSegment } from "../types";
import { parseUtc } from "./time";

export function buildBands(
  runtimes: RuntimeSegment[],
  downtimes: DowntimeSegment[],
  stoppages: StoppageSegment[]
): ChartBand[] {
  const bands: ChartBand[] = [];

  for (const r of runtimes) {
    const startMs = parseUtc(r.start_at);
    const endMs = parseUtc(r.end_at);
    if (endMs <= startMs) continue; // robustness guard: skip degenerate/inverted segments
    bands.push({
      startMs,
      endMs,
      kind: r.type === "unknown unplanned production" ? "unplanned_production" : "runtime",
      label: r.type,
    });
  }

  for (const d of downtimes) {
    const startMs = parseUtc(d.start_at);
    const endMs = parseUtc(d.end_at);
    if (endMs <= startMs) continue;
    bands.push({ startMs, endMs, kind: "downtime_unknown", label: d.downtime_name ?? d.type });
  }

  for (const s of stoppages) {
    const startMs = parseUtc(s.start_at as string);
    const endMs = parseUtc(s.end_at as string);
    if (endMs <= startMs) continue;
    bands.push({ startMs, endMs, kind: "stoppage", label: "stoppage" });
  }

  bands.sort((a, b) => a.startMs - b.startMs);
  return bands;
}
