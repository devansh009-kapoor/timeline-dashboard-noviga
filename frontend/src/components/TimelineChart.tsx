import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, Paper, Typography, Stack, Chip } from "@mui/material";
import type { ChartBand } from "../types";
import type { ChartSeries } from "../utils/chartData";
import { lowerBound } from "../utils/chartData";
import { formatIstDateTime, formatIstHHMM } from "../utils/time";

const BAND_COLORS: Record<ChartBand["kind"], string> = {
  runtime: "#26a69a",
  unplanned_production: "#c0ca33",
  downtime_unknown: "#ff8a65",
  stoppage: "#7e57c2",
};
const BAND_LABELS: Record<ChartBand["kind"], string> = {
  runtime: "Runtime",
  unplanned_production: "Unplanned Production",
  downtime_unknown: "Unplanned Downtime",
  stoppage: "Minor Stoppage",
};

const PASS_COLOR = "#2e7d32";
const FAIL_COLOR = "#c62828";

const MARGIN = { top: 16, right: 24, bottom: 32, left: 56 };
const MIN_ZOOM_SPAN_MS = 60_000; // 60s minimum zoom, per spec

interface Domain {
  fromMs: number;
  toMs: number;
}

interface Props {
  fullDomain: Domain;
  bands: ChartBand[];
  series: ChartSeries[];
  showIndividual: boolean;
  nowMs?: number | null;
  height?: number;
}

interface HoverInfo {
  x: number;
  y: number;
  tsMs: number;
  cum: number;
  result: "PASS" | "FAIL" | null;
  partModelId: string;
}

export function TimelineChart({ fullDomain, bands, series, showIndividual, nowMs, height = 420 }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(800);
  const [domain, setDomain] = useState<Domain>(fullDomain);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [brush, setBrush] = useState<{ startX: number; currentX: number } | null>(null);
  const dprRef = useRef(1);

  // Reset the view whenever a new query's full domain/data arrives.
  useEffect(() => {
    setDomain(fullDomain);
    setHover(null);
  }, [fullDomain, series, bands]);

  // Track container width responsively.
  useEffect(() => {
    if (!containerRef.current) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w) setWidth(Math.max(320, Math.floor(w)));
    });
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  const maxCum = useMemo(() => {
    let m = 0;
    for (const s of series) {
      if (s.cum.length) m = Math.max(m, s.cum[s.cum.length - 1]);
    }
    return m || 1;
  }, [series]);

  const plotWidth = Math.max(10, width - MARGIN.left - MARGIN.right);
  const plotHeight = Math.max(10, height - MARGIN.top - MARGIN.bottom);

  const xScale = useCallback(
    (tsMs: number) => MARGIN.left + ((tsMs - domain.fromMs) / (domain.toMs - domain.fromMs)) * plotWidth,
    [domain, plotWidth]
  );
  const xInvert = useCallback(
    (px: number) => domain.fromMs + ((px - MARGIN.left) / plotWidth) * (domain.toMs - domain.fromMs),
    [domain, plotWidth]
  );
  const yScale = useCallback(
    (cum: number) => MARGIN.top + plotHeight - (cum / maxCum) * plotHeight,
    [maxCum, plotHeight]
  );

  // ---- Base render (bands + axes + lines + markers) into an offscreen canvas ----
  // Only re-runs when domain/data/size change — NOT on every mousemove — so
  // brush-dragging and hovering stay cheap (they just blit this cached bitmap
  // plus a lightweight overlay).
  const renderBase = useCallback(() => {
    if (!offscreenRef.current) {
      offscreenRef.current = document.createElement("canvas");
    }
    const dpr = dprRef.current;
    const off = offscreenRef.current;
    off.width = width * dpr;
    off.height = height * dpr;
    const ctx = off.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Plot area background
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(MARGIN.left, MARGIN.top, plotWidth, plotHeight);

    // Segment bands
    for (const b of bands) {
      const x1 = Math.max(MARGIN.left, xScale(b.startMs));
      const x2 = Math.min(MARGIN.left + plotWidth, xScale(b.endMs));
      if (x2 <= x1) continue;
      ctx.fillStyle = BAND_COLORS[b.kind];
      ctx.globalAlpha = 0.35;
      ctx.fillRect(x1, MARGIN.top, x2 - x1, plotHeight);
      ctx.globalAlpha = 1;
    }

    // Y axis gridlines + labels
    ctx.strokeStyle = "#e0e0e0";
    ctx.fillStyle = "#616161";
    ctx.font = "11px Roboto, sans-serif";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const val = (maxCum * i) / yTicks;
      const y = yScale(val);
      ctx.beginPath();
      ctx.moveTo(MARGIN.left, y);
      ctx.lineTo(MARGIN.left + plotWidth, y);
      ctx.stroke();
      ctx.fillText(String(Math.round(val)), MARGIN.left - 8, y);
    }

    // X axis ticks
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const xTickCount = Math.max(2, Math.min(10, Math.floor(plotWidth / 90)));
    for (let i = 0; i <= xTickCount; i++) {
      const t = domain.fromMs + ((domain.toMs - domain.fromMs) * i) / xTickCount;
      const x = xScale(t);
      ctx.strokeStyle = "#eeeeee";
      ctx.beginPath();
      ctx.moveTo(x, MARGIN.top);
      ctx.lineTo(x, MARGIN.top + plotHeight);
      ctx.stroke();
      ctx.fillStyle = "#616161";
      ctx.fillText(formatIstHHMM(t), x, MARGIN.top + plotHeight + 6);
    }

    // Cumulative-production lines + markers, per part model.
    // Geometry note: tsMs/cum/isFail are pre-resolved numeric typed arrays
    // (see utils/chartData.ts) — this loop does only arithmetic + canvas
    // calls, no date parsing or object property lookups per point.
    series.forEach((s, seriesIdx) => {
      const lo = lowerBound(s.tsMs, domain.fromMs);
      const hi = lowerBound(s.tsMs, domain.toMs);
      const color = ["#1976d2", "#7b1fa2", "#00897b", "#ef6c00", "#5d4037", "#455a64"][seriesIdx % 6];

      // Connecting line — one path, one stroke call regardless of point count.
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      // include one point just outside each edge so the line reaches the frame
      const start = Math.max(0, lo - 1);
      const end = Math.min(s.tsMs.length, hi + 1);
      for (let i = start; i < end; i++) {
        const x = xScale(s.tsMs[i]);
        const y = yScale(s.cum[i]);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (started) ctx.stroke();

      if (showIndividual) {
        // Individual markers: circle = PASS, cross = FAIL. Every point in the
        // visible range is drawn — never thinned — so FAILs are never hidden.
        const R = 3;
        for (let i = lo; i < hi; i++) {
          const x = xScale(s.tsMs[i]);
          const y = yScale(s.cum[i]);
          if (s.isFail[i]) {
            ctx.strokeStyle = FAIL_COLOR;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(x - R, y - R);
            ctx.lineTo(x + R, y + R);
            ctx.moveTo(x + R, y - R);
            ctx.lineTo(x - R, y + R);
            ctx.stroke();
          } else {
            ctx.strokeStyle = PASS_COLOR;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(x, y, R, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      } else {
        // Coarse mode: one labeled point per hourly bucket.
        for (let i = lo; i < hi; i++) {
          const x = xScale(s.tsMs[i]);
          const y = yScale(s.cum[i]);
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(x, y, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.fillStyle = "#37474f";
          ctx.font = "10px Roboto, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(String(Math.round(s.cum[i])), x, y - 6);
        }
      }
    });

    // "now" marker for in-progress shifts
    if (nowMs && nowMs > domain.fromMs && nowMs < domain.toMs) {
      const x = xScale(nowMs);
      ctx.strokeStyle = "#1565c0";
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(x, MARGIN.top);
      ctx.lineTo(x, MARGIN.top + plotHeight);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Frame
    ctx.strokeStyle = "#bdbdbd";
    ctx.strokeRect(MARGIN.left, MARGIN.top, plotWidth, plotHeight);
  }, [bands, series, showIndividual, domain, width, height, plotWidth, plotHeight, xScale, yScale, maxCum, nowMs]);

  // Cheap paint: blit the cached base bitmap, then draw overlay (brush rect / hover highlight).
  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    const off = offscreenRef.current;
    if (!canvas || !off) return;
    const dpr = dprRef.current;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (brush) {
      const x1 = Math.min(brush.startX, brush.currentX);
      const x2 = Math.max(brush.startX, brush.currentX);
      ctx.fillStyle = "rgba(25, 118, 210, 0.15)";
      ctx.fillRect(x1, MARGIN.top, x2 - x1, plotHeight);
      ctx.strokeStyle = "#1976d2";
      ctx.strokeRect(x1, MARGIN.top, x2 - x1, plotHeight);
    }

    if (hover && !brush) {
      ctx.beginPath();
      ctx.arc(hover.x, hover.y, 5, 0, Math.PI * 2);
      ctx.strokeStyle = hover.result === "FAIL" ? FAIL_COLOR : "#1976d2";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }, [brush, hover, width, height, plotHeight]);

  useEffect(() => {
    dprRef.current = window.devicePixelRatio || 1;
    renderBase();
  }, [renderBase]);

  useEffect(() => {
    paint();
  }, [paint]);

  // ---- Interaction ----
  const rafRef = useRef<number | null>(null);
  const scheduleOverlayPaint = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      paint();
    });
  }, [paint]);

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x < MARGIN.left || x > MARGIN.left + plotWidth) return;
    setBrush({ startX: x, currentX: x });
  };

  const findNearest = (x: number): HoverInfo | null => {
    if (x < MARGIN.left || x > MARGIN.left + plotWidth) return null;
    const tsAtX = xInvert(x);
    let best: HoverInfo | null = null;
    let bestDist = Infinity;
    for (const s of series) {
      if (s.tsMs.length === 0) continue;
      const idx = Math.min(s.tsMs.length - 1, lowerBound(s.tsMs, tsAtX));
      const candidates = [idx - 1, idx].filter((i) => i >= 0 && i < s.tsMs.length);
      for (const i of candidates) {
        const px = xScale(s.tsMs[i]);
        const dist = Math.abs(px - x);
        if (dist < bestDist) {
          bestDist = dist;
          best = {
            x: px,
            y: yScale(s.cum[i]),
            tsMs: s.tsMs[i],
            cum: s.cum[i],
            result: showIndividual ? (s.isFail[i] ? "FAIL" : "PASS") : null,
            partModelId: s.partModelId,
          };
        }
      }
    }
    return bestDist < 18 ? best : null;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;

    if (brush) {
      setBrush((b) => (b ? { ...b, currentX: Math.max(MARGIN.left, Math.min(MARGIN.left + plotWidth, x)) } : b));
      scheduleOverlayPaint();
      return;
    }

    const found = findNearest(x);
    setHover(found);
    scheduleOverlayPaint();
  };

  const handleMouseUp = () => {
    if (!brush) return;
    const x1 = Math.min(brush.startX, brush.currentX);
    const x2 = Math.max(brush.startX, brush.currentX);
    setBrush(null);
    if (x2 - x1 < 4) return; // treat as a click, not a drag
    let newFrom = xInvert(x1);
    let newTo = xInvert(x2);
    if (newTo - newFrom < MIN_ZOOM_SPAN_MS) {
      const mid = (newFrom + newTo) / 2;
      newFrom = mid - MIN_ZOOM_SPAN_MS / 2;
      newTo = mid + MIN_ZOOM_SPAN_MS / 2;
    }
    setDomain({ fromMs: Math.max(fullDomain.fromMs, newFrom), toMs: Math.min(fullDomain.toMs, newTo) });
  };

  const handleDoubleClick = () => {
    setDomain(fullDomain);
  };

  const handleMouseLeave = () => {
    setHover(null);
    if (brush) setBrush(null);
    scheduleOverlayPaint();
  };

  return (
    <Paper sx={{ p: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
        <Typography variant="subtitle1" fontWeight={600}>
          Production History
        </Typography>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {(Object.keys(BAND_LABELS) as ChartBand["kind"][]).map((k) => (
            <Chip
              key={k}
              size="small"
              label={BAND_LABELS[k]}
              sx={{ bgcolor: BAND_COLORS[k], color: "#fff", opacity: 0.85 }}
            />
          ))}
        </Stack>
      </Stack>

      <Stack direction="row" gap={1} sx={{ mt: 1 }} flexWrap="wrap">
        {series.map((s, i) => (
          <Chip
            key={s.partModelId}
            size="small"
            variant="outlined"
            label={s.partModelId.slice(0, 8)}
            sx={{ borderColor: ["#1976d2", "#7b1fa2", "#00897b", "#ef6c00", "#5d4037", "#455a64"][i % 6] }}
          />
        ))}
        {showIndividual && (
          <>
            <Chip size="small" label="○ PASS" sx={{ color: PASS_COLOR }} variant="outlined" />
            <Chip size="small" label="✕ FAIL" sx={{ color: FAIL_COLOR }} variant="outlined" />
          </>
        )}
      </Stack>

      <Box ref={containerRef} sx={{ position: "relative", mt: 1.5 }}>
        <canvas
          ref={canvasRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseLeave}
          onDoubleClick={handleDoubleClick}
          style={{ display: "block", cursor: "crosshair", touchAction: "none" }}
        />
        {hover && !brush && (
          <Box
            sx={{
              position: "absolute",
              left: Math.min(hover.x + 12, width - 170),
              top: Math.max(hover.y - 40, 0),
              bgcolor: "rgba(33,33,33,0.9)",
              color: "#fff",
              px: 1.2,
              py: 0.7,
              borderRadius: 1,
              fontSize: 12,
              pointerEvents: "none",
              maxWidth: 220,
            }}
          >
            <div>{formatIstDateTime(hover.tsMs)}</div>
            {hover.result && (
              <div style={{ color: hover.result === "FAIL" ? "#ff8a80" : "#a5d6a7", fontWeight: 600 }}>
                {hover.result}
              </div>
            )}
            <div>Cumulative: {Math.round(hover.cum)}</div>
          </Box>
        )}
      </Box>

      <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: "block" }}>
        Drag to zoom into a time range · double-click to reset
      </Typography>
    </Paper>
  );
}
