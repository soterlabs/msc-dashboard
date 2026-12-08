"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowUpRightIcon, CaretDownIcon, DownloadSimpleIcon, WarningIcon } from "@phosphor-icons/react";

import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart";
import {
  Bar as RBar,
  CartesianGrid,
  ComposedChart,
  XAxis,
  YAxis,
} from "recharts";
import {
  formatCompactTokens,
  formatPrice6,
  formatTokens,
  formatAge,
  formatUtc,
  monthLong,
  shortAddress,
} from "@/lib/format";
import { explorerUrl, txUrl } from "@/lib/links";
import { paths } from "@/lib/routes";
import { downloadCsv, filteredFilename } from "@/lib/csv";
import { spendingColumns, spendingValues, spendingCsv, visibleSpendingIndices } from "@/lib/tmf/export";
import { spendingChartRows, spendingPercent, spendingKeys, spendingTotal, VIEW_LABELS, type SpendingView, type SpendingUnit } from "@/lib/tmf/chart";
import { buybackSplit, spendingBreakdown, fillGaps, isOvertakenNote } from "@/lib/tmf/domain";
import { Badge } from "@/components/ui/badge";
import {
  TMF_DAILY_WINDOW_DAYS,
  TMF_GRANULARITIES,
  type TmfGranularity,
  type TmfParameterChange,
  type TmfPeriod,
} from "@/lib/tmf/types";
import { cn } from "@/lib/utils";

import { useTmf } from "../data-context";
import {
  ActionButton,
  DataTable,
  Dash,
  FilterGroup,
  FilterItem,
  LegendItem,
  PageHeader,
  Panel,
  Prose,
  StatCard,
  Swatch,
  TableBody,
  TableHeader,
  TableRow,
  Td,
  Th,
} from "../kit";

/**
 * The labels this view uses for the four legs, chosen to say what each one is
 * rather than repeat the field name: the Splitter pulls USDS from the surplus,
 * sends part of it to buy SKY and part back to stakers, and SKY is burned
 * separately — so "buyback", "dividends" and "burned" are three different
 * things a reader can otherwise conflate.
 */
const LABELS = {
  usds_buyback: "Sky buyback (USDS)",
  usds_to_stakers: "Staking rewards — USDS",
  usds_total: "Total engine spending",
  usds_for_sky_rewards: "Staking rewards — SKY",
  usds_for_burn: "SKY bought to burn",
  usds_buyback_unknown: "Split unavailable",
  usds_for_accumulation: "Unallocated purchases",
  sky_bought: "SKY bought",
  sky_avg_price: "Avg price (USDS/SKY)",
  sky_burn_protocol: "SKY actually burned",
};

/**
 * Where the figures came from and how current they are.
 *
 * The tab is the only one reading a live source, so it is the only one that
 * can be quietly serving something stale: an API outage falls back to the
 * committed snapshot, and a snapshot renders exactly like fresh data. Saying
 * which is on screen is the whole point of carrying the discriminator this
 * far.
 */
/**
 * How current the figures are, in one line.
 *
 * `source.to_ts` is the timestamp that describes the data: the extractor stops
 * at the latest finalized block, so it trails the clock by roughly 100 minutes
 * and the block beside it is exactly what the totals cover. The producing run's
 * own timestamp used to sit here too — two instants a couple of hours apart,
 * which read as a contradiction rather than as the two facts they are.
 *
 * The fallback badge stays: a snapshot renders identically to live data, and
 * that is the one difference a reader cannot otherwise see.
 */
function Provenance({
  toTs,
  toBlock,
  tier,
  now,
}: {
  toTs: string;
  toBlock: number;
  tier: "api" | "snapshot";
  now: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span>
        Data through {formatUtc(toTs)}{" "}
        <span className="text-muted-foreground/70">({formatAge(toTs, new Date(now))})</span>{" "}
        · block {formatTokens(toBlock)}
      </span>
      {tier === "snapshot" ? (
        <Badge variant="outline" className="gap-1.5 border-destructive/40 text-destructive">
          <WarningIcon aria-hidden className="size-3" />
          Totals from the last published snapshot — live history unavailable
        </Badge>
      ) : null}
    </div>
  );
}

/**
 * The sink third parties send SKY to. Not published in the dataset — it names
 * it as "0x…dEaD" in prose — so it is taken from the `sink` column of
 * `sky_burns.csv` beside it, where every non-protocol burn lands. The protocol
 * burn used the zero address instead, via `SKY.burn()`.
 */
const DEAD_ADDRESS = "0x000000000000000000000000000000000000dEaD";

const GRANULARITY_LABEL: Record<TmfGranularity, string> = {
  daily: "Daily",
  monthly: "Monthly",
  quarterly: "Quarterly",
  annual: "Annual",
};

const chartConfig = {
  usds_for_sky_rewards: { label: LABELS.usds_for_sky_rewards, color: "var(--chart-4)" },
  usds_for_burn: { label: LABELS.usds_for_burn, color: "var(--destructive)" },
  usds_buyback_unknown: { label: LABELS.usds_buyback_unknown, color: "var(--muted-foreground)" },
  usds_for_accumulation: { label: LABELS.usds_for_accumulation, color: "var(--chart-3)" },
  usds_to_stakers: { label: LABELS.usds_to_stakers, color: "var(--chart-2)" },
  sky_burn_protocol: { label: LABELS.sky_burn_protocol, color: "var(--destructive)" },
} satisfies ChartConfig;

const SPENDING_COLORS = {
  usds_to_stakers: "var(--chart-2)", usds_for_sky_rewards: "var(--chart-4)",
  usds_for_burn: "var(--destructive)", usds_for_accumulation: "var(--chart-3)",
  usds_buyback_unknown: "var(--muted-foreground)",
};
function spendingRows(row: TmfPeriod, view: SpendingView = "all") {
  const split = { ...row, ...spendingBreakdown(row) };
  return spendingKeys(view).filter(key => key !== "usds_buyback_unknown" || split[key] > 0).map(key => ({
    label: LABELS[key], value: formatTokens(split[key]), unit: "USDS",
    percentage: spendingPercent(split[key], spendingTotal(row, view)), color: SPENDING_COLORS[key],
  }));
}

export function Buybacks({
  granularity,
  source,
  fetchedAt,
  daily,
  dailyBurns,
  last24h,
}: {
  granularity: TmfGranularity;
  /** Which tier the figures came from; see src/lib/load.ts. */
  source: "api" | "snapshot";
  /** When this render read the data — the clock the ages below are against. */
  fetchedAt: string;
  /** Aggregated from the per-kick endpoint; empty when it was unreachable. */
  daily: TmfPeriod[];
  dailyBurns: TmfPeriod[] | null;
  last24h: TmfPeriod | null;
}) {
  const tmf = useTmf();
  const router = useRouter();
  const [spendingView, setSpendingView] = React.useState<SpendingView>("all");
  const [spendingUnit, setSpendingUnit] = React.useState<SpendingUnit>("usds");
  const { totals, latest_kick: latest, source: sourceMeta } = tmf;
  /* Verbatim, minus any the data has overtaken — see isOvertakenNote. */
  const notes = React.useMemo(
    () => tmf.notes.filter((n) => !isOvertakenNote(n, totals.sky_burn_engine)),
    [tmf, totals],
  );

  // Newest first: the question a reader arrives with is what happened lately,
  // and the chart below reads the other way because time runs left to right.
  // Gap-filled before anything is drawn: upstream publishes a period only when
  // something happened in it, so the raw series jumps from Nov 2024 to Feb 2025
  // and a bar chart draws those adjacent — reading as "consecutive months"
  // rather than "the engine was idle for two".
  const series = React.useMemo(() => {
    const raw = granularity === "daily" ? daily : tmf.periods[granularity];
    return fillGaps(raw, granularity).map(row => ({ ...row, ...spendingBreakdown(row) }));
  }, [tmf, granularity, daily]);
  const rows = React.useMemo(() => [...series].reverse(), [series]);
  const spendingSeries = React.useMemo(() => spendingChartRows(series, spendingUnit, spendingView), [series, spendingUnit, spendingView]);

  // The URL is the single source of truth for every chart and the period table.
  const burnSeries = React.useMemo(() => granularity === "daily"
    ? dailyBurns ?? []
    : fillGaps(tmf.periods[granularity], granularity),
    [tmf, granularity, dailyBurns]);
  const burnTotal = burnSeries.reduce((sum, row) => sum + row.sky_burn_engine, 0);
  const correction = totals.sky_burn_supply_correction;
  /* Named by the period that carries it rather than by a literal date, so the
     footnote keeps describing whatever the API classifies this way. */
  const correctionPeriods = React.useMemo(
    () =>
      tmf.periods.monthly
        .filter((r) => r.sky_burn_supply_correction > 0)
        .map((r) => monthLong(r.period)),
    [tmf],
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Smart Burn Engine"
        description="Buybacks, staking rewards and burns"
        meta={[
          { label: "kicks", value: formatTokens(totals.kicks) },
          { label: "granularity", value: GRANULARITY_LABEL[granularity].toLowerCase() },
          { label: "chain", value: sourceMeta.chain },
        ]}
      />

      <span id="last-24-hours" className="scroll-mt-24" />
      <div className="grid grid-cols-1 gap-4 @3xl/main:grid-cols-3">
        {(["all", "rewards", "buybacks"] as SpendingView[]).map(view => (
          <StatCard key={view}
            id={{ all: "total-engine-spending", rewards: "sky-staking-rewards-spend", buybacks: "total-sky-buyback" }[view]}
            label={VIEW_LABELS[view]} value={formatCompactTokens(spendingTotal(totals, view))} unit="USDS"
            selected={view === spendingView} onSelect={() => setSpendingView(view)}
            note={{ all: "Everything the engine pulled from the surplus", rewards: "Staking rewards paid in USDS or funded through SKY purchases", buybacks: "USDS spent buying SKY on the market" }[view]}
            rows={[
              ...spendingRows(totals, view).map(item => ({ ...item, label: item.label === LABELS.usds_for_sky_rewards && view !== "all" ? `${item.label} · shared` : item.label })),
              ...(view === "buybacks" ? [
                { label: "SKY bought", value: formatCompactTokens(totals.sky_bought), unit: "SKY" },
                { label: "Average price", value: totals.sky_avg_price?.toFixed(3) ?? "—", unit: "USDS / SKY" },
              ] : []),
              { label: "Last 24 hours", value: last24h ? formatCompactTokens(spendingTotal(last24h, view)) : "Unavailable", unit: last24h ? "USDS" : undefined },
            ]}
          />
        ))}
      </div>
      <SpendingOverlap row={totals} view={spendingView} />
      <p className="text-xs text-muted-foreground">
        Staking rewards — SKY belongs to both staking rewards spend and buyback spend.
        These two totals overlap; adding them would double-count those purchases. Click a card to filter the chart.
      </p>

      <Provenance
        toTs={sourceMeta.to_ts}
        toBlock={sourceMeta.to_block}
        tier={source}
        now={fetchedAt}
      />

      <p className="text-xs leading-relaxed text-muted-foreground">
        Step 3 normally allocates 45% to SKY rewards purchases, 45% to USDS rewards and 10% to burn purchases.
        Step 4 distributes the rewards from that budget; it is not additional spending.
        SKY reward allocations are not payouts, and burn allocations are not executed burns.
      </p>

      <span id="staking-rewards-spending" className="scroll-mt-24" />
      <Panel
        id="engine-spending"
        title="Engine spending"
        hint="Purchase spending by purpose. Historical purchases are matched to next-month legacy staking rewards; unmatched purchases are unallocated. Burn purchases are separate from actual burns."
        footer="USDS spending basis. Historical attribution matches purchases to next-month legacy farm transfers. Treasury-funded rewards beyond those purchases add no spending. Unallocated purchases do not imply tokens remain unused today."
        description={
          granularity === "daily"
            ? `${VIEW_LABELS[spendingView]} · Daily · last ${TMF_DAILY_WINDOW_DAYS} days · ${spendingUnit === "usds" ? "USDS" : `% of ${VIEW_LABELS[spendingView].toLowerCase()}`}`
            : `${VIEW_LABELS[spendingView]} · ${GRANULARITY_LABEL[granularity]} · ${spendingUnit === "usds" ? "USDS" : `% of ${VIEW_LABELS[spendingView].toLowerCase()}`}`
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <FilterGroup value={[spendingView]} onValueChange={(v) => {
              if (v[0] === "all" || v[0] === "rewards" || v[0] === "buybacks") setSpendingView(v[0]);
            }} aria-label="Spending view">
              <FilterItem value="all">Total</FilterItem>
              <FilterItem value="rewards">Staking rewards</FilterItem>
              <FilterItem value="buybacks">Buybacks</FilterItem>
            </FilterGroup>
            <FilterGroup
              value={[granularity]}
              onValueChange={(v) => v[0] && router.push(paths.buybacks(v[0]))}
              aria-label="Granularity"
            >
              {/* Every filter updates the shared route, even during an API outage. */}
              {TMF_GRANULARITIES.map((g) => (
                <FilterItem key={g} value={g}>
                  {GRANULARITY_LABEL[g]}
                </FilterItem>
              ))}
            </FilterGroup>
            <FilterGroup value={[spendingUnit]} onValueChange={(v) => {
              if (v[0] === "usds" || v[0] === "percent") setSpendingUnit(v[0]);
            }} aria-label="Spending unit">
              <FilterItem value="usds">USDS</FilterItem>
              <FilterItem value="percent">%</FilterItem>
            </FilterGroup>
          </div>
        }
      >
        {/* The stack is two series of the same unit, so nothing on the bar says
            which half is which. The hover card repeats these swatches against
            the figures. */}
        <div className="mb-4 flex flex-wrap gap-4">
          {spendingKeys(spendingView).filter(key => key !== "usds_buyback_unknown" || series.some(r => r.usds_buyback_unknown > 0)).map(key => (
            <LegendItem key={key} color={SPENDING_COLORS[key]}>{LABELS[key]}</LegendItem>
          ))}
        </div>

        {/* Reachable by URL even when the per-kick endpoint is down, since the
            route is valid and only its data is missing. An empty plot would
            read as "nothing was bought". */}
        {series.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {granularity === "daily"
              ? "Daily figures are aggregated from the per-kick endpoint, which could not be reached. The other periods above are unaffected."
              : `No ${GRANULARITY_LABEL[granularity].toLowerCase()} periods in this dataset.`}
          </p>
        ) : (
        <div className="scroll-thin -mx-1 overflow-x-auto px-1">
          <ChartContainer
            config={chartConfig}
            className="aspect-auto h-72 w-full min-w-[34rem] @3xl/main:h-80"
          >
            <ComposedChart data={spendingSeries} margin={{ top: 16, left: 4, right: 4 }}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="period"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                fontSize={12}
                interval="preserveStartEnd"
              />
              <YAxis
                yAxisId="usds"
                tickLine={false}
                axisLine={false}
                width={52}
                fontSize={12}
                domain={spendingUnit === "percent" ? [0, 100] : [0, "auto"]}
                allowDataOverflow={spendingUnit === "percent"}
                tickFormatter={(v: number) => spendingUnit === "percent" ? `${v}%` : formatCompactTokens(v)}
              />
              <ChartTooltip cursor={false} content={<PeriodTooltip view={spendingView} />} />
              {spendingKeys(spendingView).map(key => (
                <RBar key={key} yAxisId="usds" dataKey={`spending.${key}`} stackId="usds"
                  fill={SPENDING_COLORS[key]} maxBarSize={48} />
              ))}
            </ComposedChart>
          </ChartContainer>
        </div>
        )}
      </Panel>

      <BurnChart
          series={burnSeries}
          granularity={granularity}
          chain={sourceMeta.chain}
          total={burnTotal}
          correction={correction}
          correctionPeriods={correctionPeriods}
          effectiveFrom={sourceMeta.tmf_effective_from}
          onGranularityChange={(value) => router.push(paths.buybacks(value))}
          unavailable={granularity === "daily" && dailyBurns === null}
        />

      <PeriodTable rows={rows} granularity={granularity} burnsAvailable={granularity !== "daily" || dailyBurns !== null} />

      <LatestKick kick={latest} chain={sourceMeta.chain} />

      <ParameterHistory changes={tmf.parameter_changes} chain={sourceMeta.chain} />

      {notes.length > 0 && (
        <Panel id="notes" title="Notes" hint="Published with the dataset; shown as written.">
          <Prose>
            <ul className="grid gap-2">
              {notes.map((note, i) => (
                <li key={i} className="text-[12.5px] leading-relaxed">
                  {note}
                </li>
              ))}
            </ul>
          </Prose>
        </Panel>
      )}

      <p className="text-xs text-muted-foreground">
        Source: soter · settlement-reports · reports/tmf/data/sbe_history.json ·
        schema {tmf.schema_version} · generated {formatUtc(tmf.generated_at)}
      </p>
    </div>
  );
}

/**
 * The burn sink, linked. Shown abbreviated because the full 40 characters would
 * swamp the sentence, with the whole address on the link and in its title so it
 * can be read and copied without leaving the page.
 */
function BurnSinkLink({ chain }: { chain: string }) {
  const url = explorerUrl(chain, DEAD_ADDRESS);
  if (!url) return <span className="font-mono text-xs">0x…dEaD</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      title={DEAD_ADDRESS}
      className="font-mono text-xs underline decoration-dotted underline-offset-2 hover:text-foreground"
    >
      0x…dEaD
    </a>
  );
}

/**
 * Every figure behind a bar, since the stack only shows two of them — and the
 * legend, because this card is where a reader looks when they want to know
 * which colour is which. A row carries a swatch only if that series is drawn:
 * the derived figures (total, kicks, price) have no colour on the chart, and
 * giving them one would invent a series that is not there.
 */
function PeriodTooltip({
  view = "all",
  active,
  payload,
}: {
  view?: SpendingView;
  active?: boolean;
  payload?: { payload?: TmfPeriod }[];
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;

  /* The total leads, at size: it is the figure the bar's height actually
     encodes, and it was previously the third of six rows in the same weight as
     the rest. The two legs sit under it with their swatches, and the SKY
     figures are demoted to a footer — they answer a different question, in a
     different unit, and were competing with the headline. */
  return (
    <div className="min-w-[15rem] rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <p className="text-muted-foreground">{row.period}</p>
      <p className="mt-0.5 text-base font-semibold tabular-nums">
        {formatTokens(spendingTotal(row, view))}
        <span className="ml-1 text-xs font-normal text-muted-foreground">USDS</span>
      </p>
      <p className="text-[11px] text-muted-foreground">{VIEW_LABELS[view]}</p>

      <dl className="mt-2 grid gap-1 border-t pt-2">
        {spendingRows(row, view).map(item => <TooltipRow key={item.label} color={item.color} label={item.label} value={`${item.value} USDS · ${item.percentage}`} />)}
        {row.sky_burn_engine > 0 && (
          <TooltipRow
            color="var(--destructive)"
            label={LABELS.sky_burn_protocol}
            value={`${formatTokens(row.sky_burn_engine)} SKY`}
          />
        )}
      </dl>

      <dl className="mt-2 grid gap-1 border-t pt-2 text-[11px] text-muted-foreground">
        <TooltipRow
          muted
          label={LABELS.sky_bought}
          value={`${formatTokens(row.sky_bought)} SKY`}
        />
        <TooltipRow muted label="SKY allocated to rewards" value={`${formatTokens(buybackSplit(row).sky_for_rewards)} SKY`} />
        <TooltipRow muted label="SKY allocated for burning" value={`${formatTokens(buybackSplit(row).sky_for_burn)} SKY`} />
        <TooltipRow muted label="Unallocated purchases" value={`${formatTokens(buybackSplit(row).sky_for_accumulation)} SKY`} />
        <TooltipRow muted label={LABELS.sky_avg_price} value={formatPrice6(row.sky_avg_price)} />
      </dl>
    </div>
  );
}

function TooltipRow({
  color,
  label,
  value,
  muted,
}: {
  color?: string;
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="flex items-center gap-1.5 text-muted-foreground">
        {color ? <Swatch color={color} /> : null}
        {label}
      </dt>
      <dd className={cn("tabular-nums", muted ? "font-normal" : "font-medium text-foreground")}>
        {value}
      </dd>
    </div>
  );
}

/**
 * SKY burned, on its own axes.
 *
 * It was a second line on the USDS chart, which put two units on one plot and
 * asked the reader to notice that the right-hand axis counted SKY — a chart
 * where 426M and 2.5M are the same unit until you look twice. Nothing is
 * comparable across the two, so they are two charts.
 */
function BurnChart({
  series,
  granularity,
  chain,
  total,
  correction,
  correctionPeriods,
  effectiveFrom,
  onGranularityChange,
  unavailable,
}: {
  series: TmfPeriod[];
  granularity: TmfGranularity;
  chain: string;
  /** Engine burns only — `sky_burn_protocol` counts the correction too. */
  total: number;
  /** The one-off correction, named in the footnote rather than hidden. */
  correction: number;
  /** Which period(s) carry it, for that footnote. */
  correctionPeriods: string[];
  /** The TMF's first cast — shown to explain the split, never to recompute it. */
  effectiveFrom: string;
  /** Updates the shared route used by both charts. */
  onGranularityChange: (value: TmfGranularity) => void;
  unavailable: boolean;
}) {
  const anyOther = series.some((r) => r.sky_burn_other > 0);
  return (
    <Panel
      id="sky-burned"
      title="SKY burned"
      hint={`Actual onchain SKY burns, recorded on their execution date—not purchases or amounts earmarked for burning. The engine took effect ${formatUtc(effectiveFrom)}; supply corrections and third-party burns are excluded.`}
      description={unavailable ? "Daily burn data unavailable" : `${GRANULARITY_LABEL[granularity]}${granularity === "daily" ? ` · last ${TMF_DAILY_WINDOW_DAYS} days · UTC` : ""} · ${formatTokens(total)} SKY burned`}
      action={<FilterGroup value={[granularity]} onValueChange={(v) => v[0] && onGranularityChange(v[0] as TmfGranularity)} aria-label="Burn granularity">
        {TMF_GRANULARITIES.map(g => <FilterItem key={g} value={g}>{GRANULARITY_LABEL[g]}</FilterItem>)}
      </FilterGroup>}
      footer={
        <div className="grid gap-1 text-xs text-muted-foreground">
          {correction > 0 ? (
            /* Named rather than silently dropped: it is a real on-chain burn,
               and someone reconciling against the chain will find it. */
            <p>
              Excludes {formatTokens(correction)} SKY retired
              {correctionPeriods.length ? ` in ${correctionPeriods.join(", ")}` : ""}, a
              one-off correction of supply created in the MKR→SKY conversion.
            </p>
          ) : null}
          {anyOther ? (
            <p>
              Third-party sends to <BurnSinkLink chain={chain} /> are excluded
              from the bars and shown in the tooltip.
            </p>
          ) : null}
        </div>
      }
    >
      {unavailable ? <p className="text-sm text-muted-foreground">Daily burn data could not be loaded. Monthly, quarterly and annual history remain available.</p> : <>
      <div className="mb-4 flex flex-wrap gap-4">
        <LegendItem color="var(--destructive)">{LABELS.sky_burn_protocol}</LegendItem>
      </div>
      <div className="scroll-thin -mx-1 overflow-x-auto px-1">
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-56 w-full min-w-[34rem] @3xl/main:h-64"
        >
          <ComposedChart data={series} margin={{ top: 16, left: 4, right: 4 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="period"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              fontSize={12}
              interval="preserveStartEnd"
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={52}
              fontSize={12}
              tickFormatter={(v: number) => formatCompactTokens(v)}
            />
            <ChartTooltip cursor={false} content={<BurnTooltip anyOther={anyOther} />} />
            <RBar
              dataKey="sky_burn_engine"
              fill="var(--color-sky_burn_protocol)"
              radius={4}
              maxBarSize={48}
            />
          </ComposedChart>
        </ChartContainer>
      </div>
      </>}
    </Panel>
  );
}

function BurnTooltip({
  active,
  payload,
  anyOther,
}: {
  view?: SpendingView;
  active?: boolean;
  payload?: { payload?: TmfPeriod }[];
  anyOther?: boolean;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="min-w-[13rem] rounded-lg border bg-popover px-3 py-2 text-xs shadow-lg">
      <p className="text-muted-foreground">{row.period}</p>
      <p className="mt-0.5 text-base font-semibold tabular-nums">
        {formatTokens(row.sky_burn_engine)}
        <span className="ml-1 text-xs font-normal text-muted-foreground">SKY</span>
      </p>
      <p className="text-[11px] text-muted-foreground">{LABELS.sky_burn_protocol}</p>
      {anyOther && (
        <dl className="mt-2 grid gap-1 border-t pt-2 text-[11px] text-muted-foreground">
          <TooltipRow
            muted
            label="Third-party sends to 0x…dEaD"
            value={`${row.sky_burn_other.toFixed(2)} SKY`}
          />
          <TooltipRow muted label="Burn events" value={formatTokens(row.burn_events)} />
        </dl>
      )}
    </div>
  );
}

function PeriodTable({
  rows,
  granularity,
  burnsAvailable,
}: {
  rows: TmfPeriod[];
  granularity: TmfGranularity;
  burnsAvailable: boolean;
}) {
  const indices = visibleSpendingIndices(rows);
  const columns = indices.map(i => spendingColumns[i]);
  const values = rows.map(row => { const all = spendingValues(row, burnsAvailable); return indices.map(i => all[i]); });
  const hasUnknown = columns.length === spendingColumns.length;
  return (
    <Panel
      id="spending-rewards-burns"
      title="Spending, rewards & burns"
      hint="Splits are shares of actual period spending, not configured parameters. SKY allocated for burning is separate from SKY actually burned."
      description={`${rows.length} ${GRANULARITY_LABEL[granularity].toLowerCase()} periods · newest first · splits reflect actual spending`}
      footer="Allocated SKY and actual burns can occur in different periods. CSV exports unrounded values; unavailable values are blank."
      action={<ActionButton disabled={rows.length === 0} onClick={() => downloadCsv(
        filteredFilename("tmf-spending", { granularity, from: rows.at(-1)?.period ?? "", to: rows[0]?.period ?? "" }),
        spendingCsv(rows, burnsAvailable),
      )}>Export to CSV<DownloadSimpleIcon className="size-3.5" /></ActionButton>}
      flush
    >
      <DataTable>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <Th rowSpan={2} scope="col">Period</Th>
            <Th colSpan={hasUnknown ? 8 : 7} scope="colgroup">Spending (USDS)</Th>
            <Th colSpan={hasUnknown ? 5 : 4} scope="colgroup">Share of engine spend (%)</Th>
            <Th colSpan={hasUnknown ? 6 : 5} scope="colgroup">SKY amounts</Th>
          </TableRow>
          <TableRow className="hover:bg-transparent">
            {columns.map(column => <Th numeric scope="col" key={column.csv}>{column.label}</Th>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => <TableRow key={row.period}>
            <Td className="font-mono text-xs">{row.period}</Td>
            {values[i].map((value, j) => <Td numeric key={columns[j].csv}>
              {value === null ? (columns[j].percent ? <Dash /> : "Unavailable")
                : columns[j].percent ? `${value.toFixed(2)}%` : formatTokens(value)}
            </Td>)}
          </TableRow>)}
        </TableBody>
      </DataTable>
    </Panel>
  );
}

function LatestKick({
  kick,
  chain,
}: {
  kick: import("@/lib/tmf/types").TmfLatestKick;
  chain: string;
}) {
  const url = txUrl(chain, kick.tx);
  return (
    <Panel
      id="latest-kick"
      title="Latest kick"
      hint="The most recent Splitter kick, and the levers in force when it ran."
      description={formatUtc(kick.ts)}
      action={
        url ? (
          <ActionButton render={<a href={url} target="_blank" rel="noreferrer" />}>
            Transaction
            <ArrowUpRightIcon className="size-3.5" />
          </ActionButton>
        ) : undefined
      }
    >
      <div className="grid grid-cols-2 gap-4 @3xl/main:grid-cols-3 @5xl/main:grid-cols-6">
        <Figure label={LABELS.usds_for_sky_rewards} value={formatTokens(buybackSplit(kick).usds_for_sky_rewards)} />
        <Figure label={LABELS.usds_for_burn} value={formatTokens(buybackSplit(kick).usds_for_burn)} />
        <Figure label={LABELS.usds_for_accumulation} value={formatTokens(buybackSplit(kick).usds_for_accumulation)} />
        {spendingBreakdown(kick).usds_buyback_unknown > 0 && <Figure label={LABELS.usds_buyback_unknown} value={formatTokens(spendingBreakdown(kick).usds_buyback_unknown)} />}
        <Figure label={LABELS.usds_to_stakers} value={formatTokens(kick.usds_to_stakers)} />
        <Figure label={LABELS.usds_total} value={formatTokens(kick.usds_total)} />
        <Figure label={LABELS.sky_bought} value={formatTokens(kick.sky_bought)} />
        {/* burn is the share of the surplus routed to the buyback, hop the
            seconds between kicks — the two levers that set the pace. */}
        <Figure
          label="Splitter burn"
          value={`${(kick.splitter_burn * 100).toFixed(0)}%`}
        />
        <Figure label="Hop" value={`${formatTokens(kick.splitter_hop)}s`} />
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        Block {formatTokens(kick.block)}
      </p>
    </Panel>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-medium tabular-nums">{value}</p>
    </div>
  );
}

/**
 * Collapsed by default: 31 rows of governance filings are context for the
 * series above, not the reason anyone opened the page.
 */
function ParameterHistory({
  changes,
  chain,
}: {
  changes: TmfParameterChange[];
  chain: string;
}) {
  const [open, setOpen] = React.useState(false);
  const rows = React.useMemo(
    () => [...changes].sort((a, b) => (a.ts < b.ts ? 1 : -1)),
    [changes],
  );

  return (
    <Panel
      id="parameter-history"
      title="Parameter history"
      hint="Every File event on the Splitter, Kicker and Flapper — the changes that set the pace and the split."
      description={`${rows.length} changes`}
      action={
        <ActionButton onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
          <CaretDownIcon className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        </ActionButton>
      }
      flush={open}
    >
      {open && (
        <DataTable>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <Th>When</Th>
              <Th>Contract</Th>
              <Th>Parameter</Th>
              <Th>Value</Th>
              <Th>Tx</Th>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((c, i) => {
              const tx = txUrl(chain, c.tx);
              // `value` is an address for a pointer re-filing (farm, flapper,
              // pip) and exact decimal digits otherwise.
              const isAddress = /^0x[0-9a-fA-F]{40}$/.test(c.value);
              const valueUrl = isAddress ? explorerUrl(chain, c.value) : null;
              return (
                <TableRow key={`${c.tx}-${c.what}-${i}`}>
                  <Td className="whitespace-nowrap">{formatUtc(c.ts)}</Td>
                  <Td>
                    <span className="font-mono text-xs">{c.contract}</span>{" "}
                    {/* The legacy and live Flapper share the MCD_FLAP role, so
                        the role alone does not say which one filed this. */}
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {shortAddress(c.address)}
                    </span>
                  </Td>
                  <Td className="font-mono text-xs">{c.what}</Td>
                  <Td className="font-mono text-xs">
                    {valueUrl ? (
                      <a
                        href={valueUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-dotted underline-offset-2"
                      >
                        {shortAddress(c.value)}
                      </a>
                    ) : (
                      c.value
                    )}
                  </Td>
                  <Td>
                    {tx ? (
                      <a
                        href={tx}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-xs underline decoration-dotted underline-offset-2"
                      >
                        {shortAddress(c.tx)}
                      </a>
                    ) : (
                      <Dash />
                    )}
                  </Td>
                </TableRow>
              );
            })}
          </TableBody>
        </DataTable>
      )}
      {!open && (
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">
          Filings to <code className="font-mono text-xs">hop</code>,{" "}
          <code className="font-mono text-xs">burn</code>,{" "}
          <code className="font-mono text-xs">farm</code>,{" "}
          <code className="font-mono text-xs">flapper</code>,{" "}
          <code className="font-mono text-xs">want</code>,{" "}
          <code className="font-mono text-xs">pip</code>,{" "}
          <code className="font-mono text-xs">kbump</code> and{" "}
          <code className="font-mono text-xs">khump</code> since the Splitter
          was deployed.
        </p>
      )}
    </Panel>
  );
}

function SpendingOverlap({ row, view }: { row: TmfPeriod; view: SpendingView }) {
  const split = { ...row, ...spendingBreakdown(row) };
  const keys = spendingKeys("all").filter(key => split[key] > 0);
  if (row.usds_total <= 0) return null;
  const usdsShare = row.usds_to_stakers / row.usds_total * 100;
  const rewardShare = spendingTotal(row, "rewards") / row.usds_total * 100;
  return <div className="text-xs text-muted-foreground" aria-label="Overlapping spending totals">
    <div style={{ width: `${rewardShare}%` }} className="mb-1 border-x border-t px-1 pt-1">Staking rewards spend</div>
    <div className="flex h-7 overflow-hidden rounded-md">
      {keys.map(key => <div key={key} style={{ width: `${split[key] / row.usds_total * 100}%`, background: SPENDING_COLORS[key], opacity: spendingKeys(view).includes(key) ? 1 : 0.25 }}
        title={`${LABELS[key]}: ${formatTokens(split[key])} USDS (${spendingPercent(split[key], row.usds_total)})${key === "usds_for_sky_rewards" ? " — included in both staking rewards and buyback spend" : ""}`}
        className="flex items-center justify-center overflow-hidden whitespace-nowrap text-white">
        {split[key] / row.usds_total > .08 ? formatCompactTokens(split[key]) : ""}
      </div>)}
    </div>
    <div style={{ marginLeft: `${usdsShare}%` }} className="mt-1 border-x border-b px-1 pb-1">Buyback spend</div>
  </div>;
}
