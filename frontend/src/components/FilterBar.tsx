import React, { useMemo } from "react";
import {
  Paper,
  Box,
  MenuItem,
  TextField,
  FormControlLabel,
  Switch,
  IconButton,
  Chip,
  Tooltip,
} from "@mui/material";
import RefreshIcon from "@mui/icons-material/Refresh";
import type { FlatAssetOption } from "../api/assets";
import type { ShiftOption } from "../utils/time";
import type { Shift } from "../types";

const LEVEL_NAMES: Record<number, string> = {
  50: "Customer",
  40: "Site",
  20: "Line",
  10: "Station",
};

export interface ShiftChoice {
  shift: Shift;
  option: ShiftOption;
  key: string; // `${shift.id}:${option.index}`
}

interface Props {
  assetOptions: FlatAssetOption[];
  selectedAssetId: string;
  onAssetChange: (id: string) => void;

  levelFilter: number | "all";
  onLevelFilterChange: (level: number | "all") => void;

  machineIds: number[];
  selectedMachineId: number | "all";
  onMachineChange: (id: number | "all") => void;

  date: string; // YYYY-MM-DD
  onDateChange: (date: string) => void;

  shiftChoices: ShiftChoice[];
  selectedShiftKey: string;
  onShiftChange: (key: string) => void;

  showIndividualProduces: boolean;
  onShowIndividualProducesChange: (v: boolean) => void;

  windowLabel: string | null;
  partModelLabel: string | null;

  onRefresh: () => void;
  refreshDisabled?: boolean;
}

export function FilterBar(props: Props) {
  const levels = useMemo(() => {
    const set = new Set(props.assetOptions.map((a) => a.assetLevelId));
    return Array.from(set).sort((a, b) => b - a);
  }, [props.assetOptions]);

  const filteredAssets = useMemo(() => {
    if (props.levelFilter === "all") return props.assetOptions;
    return props.assetOptions.filter((a) => a.assetLevelId === props.levelFilter);
  }, [props.assetOptions, props.levelFilter]);

  return (
    <Paper sx={{ p: 2, mb: 2 }}>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2, alignItems: "flex-end" }}>
        <TextField
          select
          label="Asset Level"
          size="small"
          sx={{ minWidth: 140 }}
          value={props.levelFilter}
          onChange={(e) => props.onLevelFilterChange(e.target.value === "all" ? "all" : Number(e.target.value))}
        >
          <MenuItem value="all">All Levels</MenuItem>
          {levels.map((lvl) => (
            <MenuItem key={lvl} value={lvl}>
              {LEVEL_NAMES[lvl] ?? `Level ${lvl}`}
            </MenuItem>
          ))}
        </TextField>

        <TextField
          select
          label="Asset"
          size="small"
          sx={{ minWidth: 220 }}
          value={props.selectedAssetId}
          onChange={(e) => props.onAssetChange(e.target.value)}
        >
          {filteredAssets.map((a) => (
            <MenuItem key={a.id} value={a.id}>
              {a.label}
            </MenuItem>
          ))}
        </TextField>

        <Tooltip title="Populated from the last query's machine_ids. The backend doesn't expose per-machine segment/produce filtering on these endpoints, so this narrows the display only where possible and is otherwise informational — see NOTES.md.">
          <TextField
            select
            label="Machine (optional)"
            size="small"
            sx={{ minWidth: 120 }}
            value={props.selectedMachineId}
            onChange={(e) => props.onMachineChange(e.target.value === "all" ? "all" : Number(e.target.value))}
          >
            <MenuItem value="all">—</MenuItem>
            {props.machineIds.map((id) => (
              <MenuItem key={id} value={id}>
                Machine {id}
              </MenuItem>
            ))}
          </TextField>
        </Tooltip>

        <TextField
          label="Date"
          type="date"
          size="small"
          InputLabelProps={{ shrink: true }}
          value={props.date}
          onChange={(e) => props.onDateChange(e.target.value)}
        />

        <TextField
          select
          label="Shift"
          size="small"
          sx={{ minWidth: 220 }}
          value={props.selectedShiftKey}
          onChange={(e) => props.onShiftChange(e.target.value)}
        >
          {props.shiftChoices.map((c) => (
            <MenuItem key={c.key} value={c.key}>
              {c.shift.name} ({c.option.label})
            </MenuItem>
          ))}
        </TextField>

        <FormControlLabel
          control={
            <Switch
              checked={props.showIndividualProduces}
              onChange={(e) => props.onShowIndividualProducesChange(e.target.checked)}
            />
          }
          label="Show individual produces"
        />

        <Tooltip title="Refresh">
          <span>
            <IconButton onClick={props.onRefresh} disabled={props.refreshDisabled} color="primary">
              <RefreshIcon />
            </IconButton>
          </span>
        </Tooltip>
      </Box>

      {(props.windowLabel || props.partModelLabel) && (
        <Box sx={{ display: "flex", gap: 1, mt: 1.5 }}>
          {props.windowLabel && <Chip size="small" label={props.windowLabel} />}
          {props.partModelLabel && <Chip size="small" label={props.partModelLabel} />}
        </Box>
      )}
    </Paper>
  );
}
