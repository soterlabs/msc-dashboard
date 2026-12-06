import { spendingBreakdown } from "./domain.ts";
import type { TmfPeriod } from "./types";

export type SpendingUnit = "usds" | "percent";

export const SPENDING_KEYS = ["usds_for_sky_rewards", "usds_for_burn", "usds_to_stakers",
  "usds_for_accumulation", "usds_buyback_unknown"] as const;

/** Retain raw amounts for tooltips; normalize only the chart's spending object. */
export function spendingChartRows(rows: TmfPeriod[], unit: SpendingUnit) {
  return rows.map(row => {
    const split = { ...row, ...spendingBreakdown(row) };
    return { ...split, spending: Object.fromEntries(SPENDING_KEYS.map(key => [key,
      unit === "usds" ? split[key] : row.usds_total > 0 ? split[key] / row.usds_total * 100 : 0,
    ])) };
  });
}

export function spendingPercent(amount: number, total: number): string {
  return total > 0 ? `${(amount / total * 100).toFixed(2)}%` : "—";
}
