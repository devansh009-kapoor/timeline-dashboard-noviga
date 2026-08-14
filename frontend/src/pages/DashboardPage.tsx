import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import { AppShell } from "../components/AppShell";
import { FilterBar, type ShiftChoice } from "../components/FilterBar";
import { TimelineChart } from "../components/TimelineChart";
import { HourlyTable } from "../components/HourlyTable";
import { flattenAssetTree, getAssetTree, getShifts, type FlatAssetOption } from "../api/assets";
import { getCycleTimeMetrics, getMachineIntervals } from "../api/analytics";
import { extractErrorMessage } from "../api/client";
import { expandShiftTimings, buildShiftWindowUtc, formatIstDateLabel, formatIstHHMM } from "../utils/time";
import { buildBands } from "../utils/bands";
import { buildIndividualSeries, buildCoarseSeries, type ChartSeries } from "../utils/chartData";
import {
  buildHourBuckets,
  applyRuntimes,
  applyDowntimes,
  applyStoppages,
  applyProduceCounts,
  applyCycleTimes,
  clampToNow,
  type HourBucket,
} from "../utils/bucketing";
import type { MachineIntervalsResponse, CycleTimeBucket, Shift } from "../types";

// Data is only available 22-25 June 2026 (per the assignment) — default there.
const DEFAULT_DATE = "2026-06-23";

export default function DashboardPage() {
  const [assetOptions, setAssetOptions] = useState<FlatAssetOption[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [metaLoading, setMetaLoading] = useState(true);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [levelFilter, setLevelFilter] = useState<number | "all">("all");
  const [assetId, setAssetId] = useState("");
  const [date, setDate] = useState(DEFAULT_DATE);
  const [shiftKey, setShiftKey] = useState("");
  const [showIndividualProduces, setShowIndividualProduces] = useState(false);
  const [machineFilter, setMachineFilter] = useState<number | "all">("all");

  const [intervals, setIntervals] = useState<MachineIntervalsResponse | null>(null);
  const [cycleRows, setCycleRows] = useState<CycleTimeBucket[]>([]);
  const [queryLoading, setQueryLoading] = useState(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // ---- Load asset tree + shifts once ----
  useEffect(() => {
    let cancelled = false;
    setMetaLoading(true);
    setMetaError(null);
    Promise.all([getAssetTree(), getShifts()])
      .then(([tree, shiftList]) => {
        if (cancelled) return;
        const flat = flattenAssetTree(tree);
        setAssetOptions(flat);
        setShifts(shiftList);
        // default to a Line-level asset (assetlevel_id 20) if present, else the first node
        const defaultAsset = flat.find((a) => a.assetLevelId === 20) ?? flat[0];
        if (defaultAsset) setAssetId(defaultAsset.id);
      })
      .catch((err) => !cancelled && setMetaError(extractErrorMessage(err, "Could not load asset/shift lists.")))
      .finally(() => !cancelled && setMetaLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const shiftChoices: ShiftChoice[] = useMemo(() => {
    const out: ShiftChoice[] = [];
    for (const shift of shifts) {
      for (const option of expandShiftTimings(shift.shift_timings)) {
        out.push({ shift, option, key: `${shift.id}:${option.index}` });
      }
    }
    return out;
  }, [shifts]);

  useEffect(() => {
    if (!shiftKey && shiftChoices.length > 0) {
      setShiftKey(shiftChoices[0].key);
    }
  }, [shiftChoices, shiftKey]);

  const selectedShiftChoice = shiftChoices.find((c) => c.key === shiftKey) ?? null;
  const selectedAsset = assetOptions.find((a) => a.id === assetId) ?? null;

  const window_ = useMemo(() => {
    if (!selectedShiftChoice) return null;
    return buildShiftWindowUtc(date, selectedShiftChoice.option);
  }, [date, selectedShiftChoice]);

  // ---- Fetch the timeline + cycle-time data whenever the query params change ----
  const runQuery = useCallback(async () => {
    if (!selectedAsset || !window_) return;
    setQueryLoading(true);
    setQueryError(null);
    try {
      const entityScope = {
        type: "asset" as const,
        asset: { asset_id: selectedAsset.id, asset_level_id: selectedAsset.assetLevelId },
      };
      const timeRange = { from_ts: window_.from_ts, to_ts: window_.to_ts };

      const [intervalsRes, cycleRes] = await Promise.all([
        getMachineIntervals({ entityScope, timeRange, exactProduces: showIndividualProduces }),
        getCycleTimeMetrics({ entityScope, timeRange }),
      ]);
      setIntervals(intervalsRes);
      setCycleRows(cycleRes);
    } catch (err) {
      setQueryError(extractErrorMessage(err, "Could not load dashboard data."));
    } finally {
      setQueryLoading(false);
    }
  }, [selectedAsset, window_, showIndividualProduces]);

  useEffect(() => {
    runQuery();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAsset?.id, window_?.from_ts, window_?.to_ts, showIndividualProduces, refreshTick]);

  const machineIds = intervals?.machine_ids ?? [];

  const bands = useMemo(
    () => (intervals ? buildBands(intervals.runtimes, intervals.downtimes, intervals.stoppages) : []),
    [intervals]
  );

  const series: ChartSeries[] = useMemo(() => {
    if (!intervals) return [];
    if (showIndividualProduces && intervals.produces) {
      return buildIndividualSeries(intervals.produces);
    }
    return buildCoarseSeries(intervals.produce_counts);
  }, [intervals, showIndividualProduces]);

  const nowMs = Date.now();

  const buckets: HourBucket[] = useMemo(() => {
    if (!window_) return [];
    const b = buildHourBuckets(window_.fromMs, window_.toMs);
    if (intervals) {
      applyRuntimes(b, intervals.runtimes);
      applyDowntimes(b, intervals.downtimes);
      applyStoppages(b, intervals.stoppages);
      applyProduceCounts(b, intervals.produce_counts, window_.fromMs, window_.toMs);
    }
    applyCycleTimes(b, cycleRows, window_.fromMs, window_.toMs);
    const inProgress = nowMs > window_.fromMs && nowMs < window_.toMs;
    return inProgress ? clampToNow(b, nowMs) : b;
  }, [window_, intervals, cycleRows, nowMs]);

  const isEmpty =
    !!intervals &&
    intervals.runtimes.length === 0 &&
    intervals.downtimes.length === 0 &&
    intervals.stoppages.length === 0 &&
    intervals.produce_counts.length === 0;

  const partModelLabel = series.length > 0 ? `Part model${series.length > 1 ? "s" : ""}: ${series.map((s) => s.partModelId.slice(0, 8)).join(", ")}` : null;

  const windowLabel = window_
    ? `${selectedAsset?.label ?? ""} · ${formatIstDateLabel(window_.fromMs)} ${formatIstHHMM(window_.fromMs)} – ${formatIstDateLabel(window_.toMs)} ${formatIstHHMM(window_.toMs)}`
    : null;

  return (
    <AppShell>
      {metaLoading ? (
        <Box sx={{ display: "flex", justifyContent: "center", p: 6 }}>
          <CircularProgress />
        </Box>
      ) : metaError ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => window.location.reload()}>
              Retry
            </Button>
          }
        >
          {metaError}
        </Alert>
      ) : (
        <>
          <FilterBar
            assetOptions={assetOptions}
            selectedAssetId={assetId}
            onAssetChange={setAssetId}
            levelFilter={levelFilter}
            onLevelFilterChange={setLevelFilter}
            machineIds={machineIds}
            selectedMachineId={machineFilter}
            onMachineChange={setMachineFilter}
            date={date}
            onDateChange={setDate}
            shiftChoices={shiftChoices}
            selectedShiftKey={shiftKey}
            onShiftChange={setShiftKey}
            showIndividualProduces={showIndividualProduces}
            onShowIndividualProducesChange={setShowIndividualProduces}
            windowLabel={windowLabel}
            partModelLabel={partModelLabel}
            onRefresh={() => setRefreshTick((t) => t + 1)}
            refreshDisabled={queryLoading}
          />

          {queryError && (
            <Alert
              severity="error"
              sx={{ mb: 2 }}
              action={
                <Button color="inherit" size="small" onClick={runQuery}>
                  Retry
                </Button>
              }
            >
              {queryError}
            </Alert>
          )}

          {queryLoading && !intervals ? (
            <Box sx={{ display: "flex", justifyContent: "center", p: 6 }}>
              <CircularProgress />
            </Box>
          ) : window_ ? (
            <Stack sx={{ position: "relative" }}>
              {queryLoading && (
                <Box
                  sx={{
                    position: "absolute",
                    inset: 0,
                    bgcolor: "rgba(255,255,255,0.6)",
                    zIndex: 1,
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "center",
                    pt: 4,
                  }}
                >
                  <CircularProgress size={28} />
                </Box>
              )}

              {isEmpty && (
                <Alert severity="info" sx={{ mb: 2 }}>
                  No data recorded for this machine on this shift.
                </Alert>
              )}

              <TimelineChart
                fullDomain={{ fromMs: window_.fromMs, toMs: window_.toMs }}
                bands={bands}
                series={series}
                showIndividual={showIndividualProduces}
                nowMs={nowMs > window_.fromMs && nowMs < window_.toMs ? nowMs : null}
              />
              <HourlyTable buckets={buckets} />
            </Stack>
          ) : (
            <Typography color="text.secondary">Select an asset and shift to load the dashboard.</Typography>
          )}
        </>
      )}
    </AppShell>
  );
}
