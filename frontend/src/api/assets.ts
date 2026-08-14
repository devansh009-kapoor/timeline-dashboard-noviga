import { apiClient } from "./client";
import type { AssetNode, MesEnvelope, Shift } from "../types";

export async function getAssetTree(): Promise<AssetNode[]> {
  const res = await apiClient.get<MesEnvelope<AssetNode[]>>("/core/assets/tree");
  return res.data.data;
}

export async function getShifts(): Promise<Shift[]> {
  const res = await apiClient.get<MesEnvelope<Shift[]>>("/core/shifts");
  return res.data.data;
}

/** Flatten the asset tree into a single pickable list, each entry labelled with its lineage. */
export interface FlatAssetOption {
  id: string;
  assetLevelId: number;
  label: string; // "Noviga / Noida / SMT Line 1"
  depth: number;
}

export function flattenAssetTree(nodes: AssetNode[], parentLabel = "", depth = 0): FlatAssetOption[] {
  const out: FlatAssetOption[] = [];
  for (const node of nodes) {
    const label = parentLabel ? `${parentLabel} / ${node.name}` : node.name;
    out.push({ id: node.id, assetLevelId: node.assetlevel_id, label, depth });
    if (node.children?.length) {
      out.push(...flattenAssetTree(node.children, label, depth + 1));
    }
  }
  return out;
}
