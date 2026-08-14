import React from "react";
import {
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  Box,
} from "@mui/material";
import type { HourBucket } from "../utils/bucketing";

interface Props {
  buckets: (HourBucket & { __future?: boolean })[];
}

function fmtMin(v: number): string {
  return `${v.toFixed(1).replace(/\.0$/, "")} mins`;
}

function fmtSec(v: number | null): string {
  if (v === null) return "";
  return `${Number.isInteger(v) ? v : v.toFixed(1)} secs`;
}

function fmtSecAsMin(v: number | null): string {
  if (v === null) return "";
  return `${(v / 60).toFixed(1).replace(/\.0$/, "")} mins`;
}

interface RowDef {
  label: string;
  get: (b: HourBucket) => string;
}

const ROWS: RowDef[] = [
  { label: "Total", get: (b) => String(b.total) },
  { label: "Pass", get: (b) => String(b.pass) },
  { label: "Fail", get: (b) => String(b.fail) },
  { label: "Runtime", get: (b) => fmtMin(b.runtimeMin) },
  { label: "Unplanned Production", get: (b) => fmtMin(b.unplannedProductionMin) },
  { label: "Stoppage", get: (b) => fmtMin(b.stoppageMin) },
  { label: "Unknown Downtime", get: (b) => fmtMin(b.unknownDowntimeMin) },
  { label: "Ideal Cycle Time", get: (b) => fmtSec(b.idealCycleTimeSec) },
  { label: "Actual Cycle Time", get: (b) => fmtSecAsMin(b.actualCycleTimeSec) },
];

export function HourlyTable({ buckets }: Props) {
  if (buckets.length === 0) {
    return (
      <Paper sx={{ p: 3 }}>
        <Typography color="text.secondary">No hours in the selected window.</Typography>
      </Paper>
    );
  }

  return (
    <Paper sx={{ mt: 2 }}>
      <Box sx={{ p: 2, pb: 0 }}>
        <Typography variant="subtitle1" fontWeight={600}>
          Hourly Production & Downtime Summary
        </Typography>
      </Box>
      <TableContainer sx={{ maxWidth: "100%", overflowX: "auto" }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 600, minWidth: 170 }}>Param</TableCell>
              {buckets.map((b) => (
                <TableCell key={b.index} align="center" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                  {b.label}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {ROWS.map((row) => (
              <TableRow key={row.label} hover>
                <TableCell sx={{ fontWeight: 500 }}>{row.label}</TableCell>
                {buckets.map((b) => (
                  <TableCell key={b.index} align="center">
                    {b.__future ? "" : row.get(b)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}
