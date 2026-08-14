import type { ProduceBucket, ProduceCountBucket } from "../types";
import { parseUtc } from "./time";

/**
 * One plotted series (one part model's cumulative-production line).
 * Typed arrays, not arrays-of-objects: 20k produces as three parallel
 * Float64Array/Uint8Array is ~350KB and lets the render loop index straight
 * into memory with no per-point object allocation or property lookup.
 */
export interface ChartSeries {
  partModelId: string;
  /** epoch ms, ascending */
  tsMs: Float64Array;
  /** cumulative OK+NG count at that point, same length as tsMs */
  cum: Float64Array;
  /** 1 = FAIL, 0 = PASS/unknown. Only meaningful for the individual (exact) series. */
  isFail: Uint8Array;
}

const PALETTE = ["#1976d2", "#7b1fa2", "#00897b", "#ef6c00", "#5d4037", "#455a64"];

export function colorForPartModel(partModelId: string, index: number): string {
  return PALETTE[index % PALETTE.length];
}

/** Coarse series: one point per hourly bucket, y = cumulative OK+NG up to and including that hour. */
export function buildCoarseSeries(produceCounts: ProduceCountBucket[]): ChartSeries[] {
  const byModel = new Map<string, { ts: number; count: number }[]>();
  for (const row of produceCounts) {
    const ts = parseUtc(row.bucket_start);
    const total = (row.ok_count ?? 0) + (row.ng_count ?? 0);
    const arr = byModel.get(row.part_model_id) ?? [];
    arr.push({ ts, count: total });
    byModel.set(row.part_model_id, arr);
  }

  const series: ChartSeries[] = [];
  for (const [partModelId, rows] of byModel) {
    rows.sort((a, b) => a.ts - b.ts);
    const tsMs = new Float64Array(rows.length);
    const cum = new Float64Array(rows.length);
    const isFail = new Uint8Array(rows.length); // unused in coarse mode
    let running = 0;
    rows.forEach((r, i) => {
      running += r.count;
      tsMs[i] = r.ts;
      cum[i] = running;
    });
    series.push({ partModelId, tsMs, cum, isFail });
  }
  return series;
}

/**
 * Individual series: one point per produce row, y = running cumulative count
 * (every produce — PASS or FAIL — increments the total by 1, matching the
 * coarse series' ok+ng total). `first_seen_ts` is explicitly not guaranteed
 * sorted, so we sort once here rather than assume bucket order.
 */
export function buildIndividualSeries(producesBuckets: ProduceBucket[]): ChartSeries[] {
  const byModel = new Map<string, { ts: number; fail: boolean }[]>();
  for (const bucket of producesBuckets) {
    for (const p of bucket.produces) {
      const ts = parseUtc(p.first_seen_ts);
      const arr = byModel.get(p.part_model_id) ?? [];
      arr.push({ ts, fail: p.result === "FAIL" });
      byModel.set(p.part_model_id, arr);
    }
  }

  const series: ChartSeries[] = [];
  for (const [partModelId, rows] of byModel) {
    rows.sort((a, b) => a.ts - b.ts);
    const n = rows.length;
    const tsMs = new Float64Array(n);
    const cum = new Float64Array(n);
    const isFail = new Uint8Array(n);
    rows.forEach((r, i) => {
      tsMs[i] = r.ts;
      cum[i] = i + 1;
      isFail[i] = r.fail ? 1 : 0;
    });
    series.push({ partModelId, tsMs, cum, isFail });
  }
  return series;
}

/** Binary search: index of the first element with tsMs[i] >= target. */
export function lowerBound(tsMs: Float64Array, target: number): number {
  let lo = 0;
  let hi = tsMs.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (tsMs[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
