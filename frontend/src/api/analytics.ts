import { apiClient } from "./client";
import type {
  CycleTimeBucket,
  EntityScope,
  MachineIntervalsResponse,
  MesEnvelope,
  TimeRange,
} from "../types";

export async function getMachineIntervals(params: {
  entityScope: EntityScope;
  timeRange: TimeRange;
  exactProduces: boolean;
}): Promise<MachineIntervalsResponse> {
  const res = await apiClient.post<MesEnvelope<MachineIntervalsResponse>>("/analytics-query/machine-intervals", {
    entity_scope: params.entityScope,
    time_range: params.timeRange,
    produce_counts: true,
    exact_produces: params.exactProduces,
    // Only meaningful once exact_produces is true, but harmless either way.
    group_produce_counts_by_part_model: true,
  });
  return res.data.data;
}

export async function getCycleTimeMetrics(params: {
  entityScope: EntityScope;
  timeRange: TimeRange;
}): Promise<CycleTimeBucket[]> {
  const res = await apiClient.post<MesEnvelope<CycleTimeBucket[]>>("/analytics-query", {
    entity_scope: params.entityScope,
    metrics: ["ideal_cycle_time_seconds", "actual_cycle_time_seconds"],
    time_range: params.timeRange,
    distribution: "hourly",
  });
  return res.data.data;
}
