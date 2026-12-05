import { toCsv } from "../csv.ts";
import { buybackSplit } from "./domain.ts";
import type { TmfPeriod } from "./types";

/** Stable column order shared by the table and export. Percentages use 0–100. */
export const spendingColumns = [
  { label: "Total", csv: "Total spending (USDS)" },
  { label: "SKY rewards", csv: "SKY rewards purchases (USDS)" },
  { label: "Burn purchases", csv: "Burn purchases (USDS)" },
  { label: "USDS rewards", csv: "USDS rewards funding (USDS)" },
  { label: "Unattributed", csv: "Unattributed buybacks (USDS)" },
  { label: "SKY rewards", csv: "SKY rewards purchases (%)", percent: true },
  { label: "Burn purchases", csv: "Burn purchases (%)", percent: true },
  { label: "USDS rewards", csv: "USDS rewards funding (%)", percent: true },
  { label: "Unattributed", csv: "Unattributed buybacks (%)", percent: true },
  { label: "Purchased", csv: "SKY purchased" },
  { label: "For rewards", csv: "SKY allocated to rewards" },
  { label: "For burning", csv: "SKY allocated for burning" },
  { label: "Unattributed", csv: "SKY unattributed" },
  { label: "Actually burned", csv: "SKY actually burned (engine)" },
] satisfies { label: string; csv: string; percent?: boolean }[];

export function spendingValues(row: TmfPeriod, burnsAvailable: boolean): (number | null)[] {
  const split = buybackSplit(row);
  const spending = [split.usds_for_sky_rewards, split.usds_for_burn,
    row.usds_to_stakers, split.usds_buyback_unattributed];
  return [row.usds_total, ...spending,
    ...spending.map(value => row.usds_total > 0 ? value / row.usds_total * 100 : null),
    row.sky_bought, split.sky_for_rewards, split.sky_for_burn, split.sky_unattributed,
    burnsAvailable ? row.sky_burn_engine : null];
}

/** Export the supplied view verbatim: no regrouping, sorting or extra periods. */
export function spendingCsv(rows: TmfPeriod[], burnsAvailable: boolean): string {
  return toCsv(["Period", ...spendingColumns.map(column => column.csv)],
    rows.map(row => [row.period, ...spendingValues(row, burnsAvailable)]));
}
