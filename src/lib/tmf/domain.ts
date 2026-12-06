/**
 * Derived series for the Buybacks & Burn tab.
 *
 * Two jobs, both pure, both here rather than in the view so they can be tested
 * without rendering: turning per-kick rows into daily aggregates, and putting
 * back the periods the published document leaves out.
 */
import type { TmfAttribution, TmfGranularity, TmfKick, TmfPeriod, TmfBurn } from "./types";

/**
 * Whether a published note has been overtaken by the data it describes.
 *
 * The notes are rendered verbatim, which is right — they are the dataset's own
 * caveats and paraphrasing them would be worse. But one of them still calls the
 * engine's first burn "scheduled", and it cast on 2026-09-13, so the tab was
 * showing a chart of that burn above a note saying it had not happened.
 *
 * Keyed on the data rather than on a note index: it is suppressed only once an
 * engine burn exists, so the note is shown while it is true. And it matches the
 * stale phrasing, so a rewrite upstream — the real fix — brings the new text
 * straight back rather than staying hidden behind this.
 */
export function isOvertakenNote(note: string, skyBurnEngine: number): boolean {
  return (
    skyBurnEngine > 0 &&
    /first TMF[- ]rule burn/i.test(note) &&
    /\bis scheduled\b/i.test(note)
  );
}

const BASE_ATTRIBUTION_FIELDS = [
  "usds_for_sky_rewards", "usds_for_burn", "usds_buyback_unattributed",
  "sky_for_rewards", "sky_for_burn", "sky_unattributed",
] as const;

export const ATTRIBUTION_FIELDS = [...BASE_ATTRIBUTION_FIELDS,
  "usds_for_accumulation", "sky_for_accumulation"] as const;

/** Keep missing/invalid attribution visible; never infer policy in the browser. */
export function buybackSplit(row: TmfAttribution & { usds_buyback: number; sky_bought: number }): Required<TmfAttribution> {
  const valid = BASE_ATTRIBUTION_FIELDS.every(k => typeof row[k] === "number" && Number.isFinite(row[k]) && row[k]! >= 0);
  if (valid &&
      Math.abs(row.usds_for_sky_rewards! + row.usds_for_burn! + row.usds_buyback_unattributed! - row.usds_buyback) <= 0.031 &&
      Math.abs(row.sky_for_rewards! + row.sky_for_burn! + row.sky_unattributed! - row.sky_bought) <= 0.031) {
    // A missing/invalid subset stays unknown. Never infer historical policy in the browser.
    const accumulationValid = typeof row.usds_for_accumulation === "number" && Number.isFinite(row.usds_for_accumulation) &&
      typeof row.sky_for_accumulation === "number" && Number.isFinite(row.sky_for_accumulation) &&
      row.usds_for_accumulation >= 0 && row.sky_for_accumulation >= 0 &&
      row.usds_for_accumulation <= row.usds_buyback_unattributed! && row.sky_for_accumulation <= row.sky_unattributed!;
    return { ...Object.fromEntries(BASE_ATTRIBUTION_FIELDS.map(k => [k, row[k]])),
      usds_for_accumulation: accumulationValid ? row.usds_for_accumulation! : 0,
      sky_for_accumulation: accumulationValid ? row.sky_for_accumulation! : 0,
    } as Required<TmfAttribution>;
  }
  return { usds_for_sky_rewards: 0, usds_for_burn: 0, usds_buyback_unattributed: row.usds_buyback,
    sky_for_rewards: 0, sky_for_burn: 0, sky_unattributed: row.sky_bought,
    usds_for_accumulation: 0, sky_for_accumulation: 0 };
}

/** Mutually exclusive display categories: accumulation is already inside legacy totals. */
export function spendingBreakdown(row: TmfAttribution & { usds_buyback: number; sky_bought: number }) {
  const split = buybackSplit(row);
  return { ...split,
    usds_buyback_unknown: split.usds_buyback_unattributed - split.usds_for_accumulation,
    sky_unknown: split.sky_unattributed - split.sky_for_accumulation,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** An empty period — the shape a gap takes. */
function zeroPeriod(period: string): TmfPeriod {
  return {
    ...Object.fromEntries(ATTRIBUTION_FIELDS.map(k => [k, 0])),
    period,
    kicks: 0,
    usds_buyback: 0,
    usds_to_stakers: 0,
    usds_total: 0,
    sky_bought: 0,
    // No trade to price and no kick to timestamp. Zero would be a figure.
    sky_avg_price: null,
    sky_burn_protocol: 0,
    sky_burn_engine: 0,
    sky_burn_supply_correction: 0,
    sky_burn_other: 0,
    burn_events: 0,
    first_ts: null,
    last_ts: null,
  };
}

/** Sums a set of kicks into one period row, priced the way the document does. */
export function aggregateKicks(kicks: TmfKick[], period: string): TmfPeriod {
  const row = zeroPeriod(period);
  if (!kicks.length) return row;

  const ordered = [...kicks].sort((a, b) => (a.ts < b.ts ? -1 : 1));
  row.kicks = ordered.length;
  for (const k of ordered) {
    row.usds_buyback += k.usds_buyback;
    row.usds_to_stakers += k.usds_to_stakers;
    row.usds_total += k.usds_total;
    row.sky_bought += k.sky_bought;
    const split = buybackSplit(k);
    for (const field of ATTRIBUTION_FIELDS) row[field] = (row[field] ?? 0) + split[field];
  }
  for (const field of ATTRIBUTION_FIELDS) row[field] = round2(row[field] ?? 0);
  row.usds_buyback = round2(row.usds_buyback);
  row.usds_to_stakers = round2(row.usds_to_stakers);
  row.usds_total = round2(row.usds_total);
  row.sky_bought = round2(row.sky_bought);
  // Volume-weighted, as the document computes it: total spent over total bought
  // rather than a mean of per-kick prices, which would weight a $600 kick like
  // a $600,000 one.
  row.sky_avg_price =
    row.sky_bought > 0 ? Math.round((row.usds_buyback / row.sky_bought) * 1e6) / 1e6 : null;
  row.first_ts = ordered[0].ts;
  row.last_ts = ordered[ordered.length - 1].ts;
  return row;
}

/** Kicks → one row per UTC day, oldest first. Days with no kicks are absent. */
export function dailyPeriods(kicks: TmfKick[]): TmfPeriod[] {
  const byDay = new Map<string, TmfKick[]>();
  for (const k of kicks) {
    const day = k.ts.slice(0, 10);
    const bucket = byDay.get(day);
    if (bucket) bucket.push(k);
    else byDay.set(day, [k]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, rows]) => aggregateKicks(rows, day));
}

/* ------------------------------------------------------------------- gaps */

/** "2026-03" → 2026*12+2; the inverse of `fromIndex`. */
function toIndex(period: string, granularity: TmfGranularity): number {
  const year = Number(period.slice(0, 4));
  if (granularity === "annual") return year;
  if (granularity === "quarterly") return year * 4 + (Number(period.slice(6)) - 1);
  return year * 12 + (Number(period.slice(5, 7)) - 1);
}

function fromIndex(index: number, granularity: TmfGranularity): string {
  if (granularity === "annual") return String(index);
  if (granularity === "quarterly") {
    return `${Math.floor(index / 4)}-Q${(index % 4) + 1}`;
  }
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/**
 * Puts back the periods the document omits.
 *
 * Upstream publishes a period only when it holds a kick or a burn, so the
 * series jumps — from November 2024 straight to February 2025 — and a bar
 * chart drawn from it spaces those two a bar apart, which reads as "these
 * months are adjacent" rather than "nothing happened in between". The gaps are
 * real data: the engine was idle.
 *
 * Daily rows are filled by calendar date; the rest by their own period index.
 */
export function fillGaps(rows: TmfPeriod[], granularity: TmfGranularity): TmfPeriod[] {
  if (rows.length < 2) return rows;
  const ordered = [...rows].sort((a, b) => (a.period < b.period ? -1 : 1));

  if (granularity === "daily") {
    const out: TmfPeriod[] = [];
    const day = (s: string) => Date.parse(`${s}T00:00:00Z`);
    const last = day(ordered[ordered.length - 1].period);
    const byDay = new Map(ordered.map((r) => [r.period, r]));
    for (let t = day(ordered[0].period); t <= last; t += 86_400_000) {
      const key = new Date(t).toISOString().slice(0, 10);
      out.push(byDay.get(key) ?? zeroPeriod(key));
    }
    return out;
  }

  // Step 1, always: `toIndex` already counts in the granularity's own unit, so
  // consecutive quarters differ by 1 there, not by 3 months.
  const out: TmfPeriod[] = [];
  const byIndex = new Map(ordered.map((r) => [toIndex(r.period, granularity), r]));
  const first = toIndex(ordered[0].period, granularity);
  const final = toIndex(ordered[ordered.length - 1].period, granularity);
  for (let i = first; i <= final; i += 1) {
    out.push(byIndex.get(i) ?? zeroPeriod(fromIndex(i, granularity)));
  }
  return out;
}

/** Calendar-day burns, including zero days through the history's observed cutoff. */
export function dailyBurnPeriods(burns: TmfBurn[], since: Date, through: Date): TmfPeriod[] {
  const days = new Map<string, TmfPeriod>();
  const start = Date.parse(since.toISOString().slice(0, 10) + "T00:00:00Z");
  for (let t = start; t <= through.getTime(); t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    days.set(day, zeroPeriod(day));
  }
  for (const burn of burns) {
    const timestamp = Date.parse(burn.ts);
    if (timestamp < since.getTime() || timestamp > through.getTime()) continue;
    const row = days.get(burn.ts.slice(0, 10));
    if (!row) continue;
    row.burn_events++;
    if (burn.kind === "engine") row.sky_burn_engine += burn.sky_amount;
    else if (burn.kind === "supply_correction") row.sky_burn_supply_correction += burn.sky_amount;
    else row.sky_burn_other += burn.sky_amount;
  }
  return [...days.values()].map(row => ({ ...row,
    sky_burn_engine: round2(row.sky_burn_engine),
    sky_burn_supply_correction: round2(row.sky_burn_supply_correction),
    sky_burn_protocol: round2(row.sky_burn_engine + row.sky_burn_supply_correction),
    sky_burn_other: round2(row.sky_burn_other),
  }));
}

/** Match the buyback chart/table to the burn chart's UTC window and observed cutoff. */
export function dailyActivityPeriods(kicks: TmfKick[], burns: TmfBurn[] | null, since: Date, through: Date): TmfPeriod[] {
  const buys = new Map(dailyPeriods(kicks.filter(k => {
    const ts = Date.parse(k.ts);
    return ts >= since.getTime() && ts <= through.getTime();
  })).map(row => [row.period, row]));
  return dailyBurnPeriods(burns ?? [], since, through).map(burn => {
    const buy = buys.get(burn.period);
    return buy ? { ...buy,
      sky_burn_engine: burn.sky_burn_engine,
      sky_burn_supply_correction: burn.sky_burn_supply_correction,
      sky_burn_protocol: burn.sky_burn_protocol,
      sky_burn_other: burn.sky_burn_other,
      burn_events: burn.burn_events,
    } : burn;
  });
}
