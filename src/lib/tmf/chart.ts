import { spendingBreakdown } from "./domain.ts";
import type { TmfPeriod } from "./types";

export type SpendingUnit = "usds" | "percent";
export type SpendingView = "all" | "rewards" | "buybacks";
export const VIEW_LABELS = { all: "Total engine spend", rewards: "SKY staking rewards spend", buybacks: "SKY buyback spend" };
export const SPENDING_KEYS = ["usds_to_stakers", "usds_for_sky_rewards", "usds_for_burn",
  "usds_for_accumulation", "usds_buyback_unknown"] as const;
export function spendingKeys(view: SpendingView) {
  return SPENDING_KEYS.filter(key => view === "all" || (view === "rewards"
    ? key === "usds_to_stakers" || key === "usds_for_sky_rewards" : key !== "usds_to_stakers"));
}
export function spendingTotal(row: TmfPeriod, view: SpendingView): number {
  if (view === "all") return row.usds_total;
  if (view === "buybacks") return row.usds_buyback;
  return row.usds_to_stakers + spendingBreakdown(row).usds_for_sky_rewards;
}
/** Raw amounts remain intact; percentages refer to the selected group's spend. */
export function spendingChartRows(rows: TmfPeriod[], unit: SpendingUnit, view: SpendingView = "all") {
  return rows.map(row => {
    const split = { ...row, ...spendingBreakdown(row) };
    const total = spendingTotal(row, view);
    return { ...split, spending: Object.fromEntries(spendingKeys(view).map(key => [key,
      unit === "usds" ? split[key] : total > 0 ? split[key] / total * 100 : 0,
    ])) };
  });
}
export function spendingPercent(amount: number, total: number): string {
  return total > 0 ? `${(amount / total * 100).toFixed(2)}%` : "—";
}
