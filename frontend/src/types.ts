// Shapes mirror the MES's *unwrapped* `data` payloads (see Appendix A).

export interface MesEnvelope<T> {
  trace_id: string | null;
  status_code: number;
  message: string;
  data: T;
}

export interface User {
  id: string;
  hid?: number;
  username: string;
  name: string;
  email: string;
  customer_id?: string;
  customer_name?: string;
  designation_id?: string;
  designation_name?: string;
  department_id?: string;
  department_name?: string;
  status?: string;
  roles: string[];
}

export interface AssetNode {
  id: string;
  name: string;
  codename: string | null;
  assetlevel_id: number;
  hierarchy: unknown;
  children: AssetNode[];
}

export interface Shift {
  id: string;
  code: string;
  name: string;
  shift_timings: string[]; // "HH:MM" IST start times
  is_active: boolean;
}

export type RuntimeType = "planned" | "unknown unplanned production" | string;
export type DowntimeType = "unknown" | string;

export interface RuntimeSegment {
  start_at: string; // UTC ISO
  end_at: string; // UTC ISO
  type: RuntimeType;
  runtime_name: string | null;
}

export interface DowntimeSegment {
  start_at: string;
  end_at: string;
  downtime_name: string | null;
  type: DowntimeType;
}

export interface StoppageSegment {
  start_at: string;
  end_at: string;
  type: string;
  [key: string]: unknown;
}

export interface ProduceCountBucket {
  bucket_start: string; // UTC ISO, hourly
  part_model_id: string;
  ok_count: number;
  ng_count: number;
}

export interface ProduceRow {
  produce_id: string;
  first_seen_ts: string; // UTC ISO — NOT guaranteed sorted
  result: "PASS" | "FAIL" | string;
  produce_type: string;
  part_model_id: string;
}

export interface ProduceBucket {
  bucket_start: string;
  part_model_id: string;
  produces: ProduceRow[];
}

export interface MachineIntervalsResponse {
  machine_ids: number[];
  runtimes: RuntimeSegment[];
  downtimes: DowntimeSegment[];
  stoppages: StoppageSegment[];
  produce_counts: ProduceCountBucket[];
  produces?: ProduceBucket[]; // only present when exact_produces: true
}

export interface CycleTimeBucket {
  entity_type?: string;
  entity_id: string;
  parent_entity?: string | null;
  asset_level_id?: number;
  bucket_start: string; // UTC ISO, hourly
  shift_id?: string | null;
  ideal_cycle_time_seconds: number | null;
  actual_cycle_time_seconds: number | null;
  [key: string]: unknown;
}

export interface EntityScope {
  type: "asset";
  asset: { asset_id: string; asset_level_id: number };
}

export interface TimeRange {
  from_ts: string; // UTC ISO
  to_ts: string; // UTC ISO
}

// A single flattened marker used by the chart, regardless of whether it came
// from `produce_counts` (coarse) or `produces` (individual).
export interface ChartMarker {
  tsMs: number; // epoch ms, IST-equivalent instant (same instant, just used for x-projection)
  result: "PASS" | "FAIL";
}

// A single flattened, typed timeline band used by the chart + table.
export type BandKind = "runtime" | "unplanned_production" | "downtime_unknown" | "stoppage";

export interface ChartBand {
  startMs: number;
  endMs: number;
  kind: BandKind;
  label: string;
}
