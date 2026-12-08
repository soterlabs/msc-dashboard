import { toCsv } from "../csv.ts";
import { spendingBreakdown } from "./domain.ts";
import type { TmfPeriod } from "./types";

/** Stable column order shared by the table and export. Percentages use 0–100. */
export const spendingColumns = [
  { label: "Total engine spend", csv: "Total spending (USDS)" },
  { label: "SKY staking rewards spend", csv: "SKY staking rewards spend (USDS)" },
  { label: "SKY buyback spend", csv: "SKY buyback spend (USDS)" },
  { label: "Staking rewards — USDS", csv: "Staking rewards — USDS (USDS)" },
  { label: "Staking rewards — SKY", csv: "Staking rewards — SKY (USDS)" },
  { label: "SKY bought to burn", csv: "SKY bought to burn (USDS)" },
  { label: "Unallocated purchases", csv: "Unallocated purchases (USDS)" },
  { label: "Split unavailable", csv: "Unclassified buybacks (USDS)" },
  { label: "Staking rewards — USDS", csv: "Staking rewards — USDS (%)", percent: true },
  { label: "Staking rewards — SKY", csv: "Staking rewards — SKY (%)", percent: true },
  { label: "SKY bought to burn", csv: "SKY bought to burn (%)", percent: true },
  { label: "Unallocated purchases", csv: "Unallocated purchases (%)", percent: true },
  { label: "Split unavailable", csv: "Unclassified buybacks (%)", percent: true },
  { label: "Purchased", csv: "SKY purchased" },
  { label: "For rewards", csv: "SKY allocated to rewards" },
  { label: "For burning", csv: "SKY allocated for burning" },
  { label: "Unallocated", csv: "SKY unallocated" },
  { label: "Split unavailable", csv: "SKY unclassified" },
  { label: "Actually burned", csv: "SKY actually burned (engine)" },
] satisfies { label: string; csv: string; percent?: boolean }[];

export function spendingValues(row: TmfPeriod, burnsAvailable: boolean): (number | null)[] {
  const split = spendingBreakdown(row);
  const spending = [row.usds_to_stakers, split.usds_for_sky_rewards, split.usds_for_burn, split.usds_for_accumulation, split.usds_buyback_unknown];
  return [row.usds_total, row.usds_to_stakers + split.usds_for_sky_rewards, row.usds_buyback, ...spending,
    ...spending.map(value => row.usds_total > 0 ? value / row.usds_total * 100 : null),
    row.sky_bought, split.sky_for_rewards, split.sky_for_burn, split.sky_for_accumulation, split.sky_unknown,
    burnsAvailable ? row.sky_burn_engine : null];
}

/** Export the supplied view verbatim: no regrouping, sorting or extra periods. */
export function visibleSpendingIndices(rows: TmfPeriod[]): number[] {
  const unknown = rows.some(row => { const s = spendingBreakdown(row); return s.usds_buyback_unknown > 0 || s.sky_unknown > 0; });
  return spendingColumns.flatMap((column, i) => unknown || !column.csv.toLowerCase().includes("unclassified") ? [i] : []);
}

export function spendingCsv(rows: TmfPeriod[], burnsAvailable: boolean): string {
  const indices = visibleSpendingIndices(rows);
  return toCsv(["Period", ...indices.map(i => spendingColumns[i].csv)],
    rows.map(row => { const values = spendingValues(row, burnsAvailable); return [row.period, ...indices.map(i => values[i])]; }));
}
