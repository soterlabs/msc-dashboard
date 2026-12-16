import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DataTable, PageHeader, Panel, StatCard, TableBody, TableHeader, TableRow, Td, Th } from "@/components/kit";
import { ReadNotice } from "@/components/daily-revenue/report";
import { CopyLink } from "@/components/daily-revenue/copy-link";
import { revenueClient, REVENUE_PUBLIC_URL } from "@/lib/daily-revenue/api";
import { addMoney, compareMoney } from "@/lib/daily-revenue/decimal";
import { DAILY_PRIMES, primeName } from "@/lib/daily-revenue/types";
import { newestPublishedMonth, completedMonths, costReason, hasAllocations, monthlyUsd, overviewYields, parseMonthlyRoute, percent, type MonthlyAllocation } from "@/lib/monthly-allocations/model";
import { paths } from "@/lib/routes";

export const dynamic = "force-dynamic";
const knownCosts = (rows: MonthlyAllocation[]) => rows.filter(r => r.borrowing_cost_usd !== null);
const notApplicable = (name: string) => `Not applicable: ${name} has no allocation venues, so there are no allocation yields to report.`;

export default async function Page({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params;
  if (!path.length) redirect(paths.monthlyAllocations(await newestPublishedMonth((p, m) => revenueClient.monthly(p, m))));
  const route = parseMonthlyRoute(path);
  if (!route) notFound();
  const { month, prime, venue } = route;
  if (prime && venue && !hasAllocations(prime)) notFound();
  const selected = prime ? [prime] : [...DAILY_PRIMES];
  // Primes without allocations are never read: their yields are not applicable.
  const reads = await Promise.all(selected.map(p => hasAllocations(p) ? revenueClient.monthly(p, month) : null));
  const monthLabel = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const months = completedMonths();
  const doc = reads[0]?.data;
  const allocation = venue && doc ? doc.allocations.find(r => r.venue_id === venue) : undefined;
  if (venue && doc && !allocation && !reads[0]?.error) notFound();
  const sorted = doc ? [...doc.allocations].sort((a, b) => a.borrowing_cost_usd === null ? (b.borrowing_cost_usd === null ? 0 : 1) : b.borrowing_cost_usd === null ? -1 : compareMoney(b.borrowing_cost_usd, a.borrowing_cost_usd)) : [];
  return <div className="space-y-6">
    <nav aria-label="Breadcrumb" className="flex flex-wrap gap-2 text-sm text-muted-foreground">
      <Link href={prime ? paths.ssrPartner(prime, month) : paths.ssr()}>Prime Agent Revenues</Link>
      <span>/</span><Link href={paths.monthlyAllocations(month)}>Yields per venue</Link>
      {prime && <><span>/</span><Link href={paths.monthlyAllocations(month, prime)}>{primeName(prime)}</Link></>}
      {venue && <><span>/</span><span>{allocation?.label ?? venue}</span></>}
    </nav>
    <PageHeader title={allocation?.label ?? (prime ? primeName(prime) : "Yields per venue")}
      description={`${monthLabel} · provisional allocation analytics · USD`} actions={<CopyLink />} />
    <nav aria-label="Report month" className="flex flex-wrap gap-3 text-sm">
      {months.map(m => <Link key={m} href={paths.monthlyAllocations(m, prime, venue)} aria-current={m === month ? "page" : undefined} className={m === month ? "font-semibold underline" : "text-muted-foreground hover:underline"}>{m}</Link>)}
    </nav>
    <nav aria-label="Yield report prime agent" className="flex flex-wrap gap-3 text-sm">
      <Link href={paths.monthlyAllocations(month)} aria-current={!prime ? "page" : undefined} className={!prime ? "font-semibold underline" : "hover:underline"}>All primes</Link>
      {DAILY_PRIMES.map(p => <Link key={p} href={paths.monthlyAllocations(month, p)} aria-current={prime === p ? "page" : undefined}
        className={prime === p ? "font-semibold underline" : "text-muted-foreground hover:underline"}>{primeName(p)}</Link>)}
    </nav>
    <p className="text-sm text-muted-foreground">Availability is shown for the selected month. A dash means unavailable, never zero; funding or capital gaps can leave net yields pending even when gross yields are available.</p>
    {!prime ? <div className="grid gap-4 md:grid-cols-2">{selected.map((p, i) => {
      const read = reads[i];
      if (!read) return <Panel key={p} title={primeName(p)}><p className="text-sm text-muted-foreground">{notApplicable(primeName(p))}</p></Panel>;
      const data = read.data, known = knownCosts(data?.allocations ?? []);
      return <Panel key={p} title={<Link className="hover:underline" href={paths.monthlyAllocations(month, p)}>{primeName(p)} →</Link>}>
        {data ? <><p className="text-2xl font-semibold tabular-nums">{known.length ? monthlyUsd(addMoney(known.map(r => r.borrowing_cost_usd!))) : "—"}</p>
          <p className="text-sm text-muted-foreground">Known allocation costs · {known.length} of {data.allocations.length} rows have a cost. This subtotal is not the prime’s total financing charge.</p>
          <p className="mt-3 text-xs text-muted-foreground">Up to three allocations by gross APY · open the prime for all allocations.</p>
          <DataTable><TableHeader><TableRow><Th>Allocation</Th><Th>Gross APY</Th><Th>Net APY</Th></TableRow></TableHeader>
            <TableBody>{overviewYields(data.allocations).map(row => <TableRow key={row.venue_id}>
              <Td><Link className="hover:underline" href={paths.monthlyAllocations(month, p, row.venue_id)}>{row.label}</Link></Td>
              <Td className="tabular-nums whitespace-nowrap">{percent(row.gross_apy)}</Td><Td className="tabular-nums whitespace-nowrap">{percent(row.net_apy)}</Td>
            </TableRow>)}</TableBody></DataTable></> : <p className="text-sm">{read.source === "missing" ? "No published monthly allocation data." : "Monthly data temporarily unavailable."}</p>}
        <ReadNotice read={read} />
      </Panel>;
    })}</div> : !reads[0] ? <Panel title="Not applicable"><p>{notApplicable(primeName(prime))}</p></Panel>
    : !doc || (venue && !allocation) ? <Panel title="Monthly allocation data unavailable"><p>No verified data is available for this selection.</p><ReadNotice read={reads[0]} /></Panel> : <>
      {allocation ? <>
        <p className="text-sm text-muted-foreground">{allocation.venue_id} · {costReason(allocation)}</p>
        <div className="grid gap-4 sm:grid-cols-3"><StatCard label="Monthly borrowing cost" value={monthlyUsd(allocation.borrowing_cost_usd)} />
          <StatCard label="Gross yield · annualized (APY)" value={percent(allocation.gross_apy)} />
          <StatCard label="Net yield · annualized (APY)" value={percent(allocation.net_apy)} /></div>
        <Panel title="Monthly return and capital"><dl className="grid gap-4 sm:grid-cols-2">
          {[["Gross monthly return", percent(allocation.gross_monthly_return)], ["Net monthly return", percent(allocation.net_monthly_return)],
            ["Gross revenue", monthlyUsd(allocation.gross_revenue_usd)], ["Prime-retained revenue", monthlyUsd(allocation.prime_retained_revenue_usd)],
            ["Net PnL", monthlyUsd(allocation.net_pnl_usd)], ["Average original principal", monthlyUsd(allocation.average_original_principal_usd)],
            ["Average yield exposure", monthlyUsd(allocation.average_yield_exposure_usd)]].map(([label, value]) => <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}
        </dl><p className="mt-4 text-sm text-muted-foreground">Yield denominator: {allocation.yield_denominator ?? "Unavailable"}.</p></Panel>
      </> : <Panel title="Borrowing costs and yields per allocation">
        <DataTable><TableHeader><TableRow><Th>Allocation</Th><Th>Monthly borrowing cost</Th><Th>Gross monthly return</Th><Th>Net monthly return</Th><Th>Gross APY</Th><Th>Net APY</Th><Th>Funding / availability</Th></TableRow></TableHeader>
          <TableBody>{sorted.map(r => <TableRow key={r.venue_id}>
            <Td><Link className="font-medium hover:underline" href={paths.monthlyAllocations(month, prime, r.venue_id)}>{r.label}</Link><div className="text-xs text-muted-foreground">{r.venue_id}</div></Td>
            <Td className="tabular-nums whitespace-nowrap">{monthlyUsd(r.borrowing_cost_usd)}</Td><Td className="tabular-nums whitespace-nowrap">{percent(r.gross_monthly_return)}</Td><Td className="tabular-nums whitespace-nowrap">{percent(r.net_monthly_return)}</Td><Td className="tabular-nums whitespace-nowrap">{percent(r.gross_apy)}</Td><Td className="tabular-nums whitespace-nowrap">{percent(r.net_apy)}</Td><Td>{costReason(r)}</Td>
          </TableRow>)}</TableBody></DataTable>
      </Panel>}
      <ReadNotice read={reads[0]} />
      <p className="text-xs text-muted-foreground">Published {doc.published_at} · <a className="underline" href={`${REVENUE_PUBLIC_URL}/v3/reporting/allocation-yields?prime=${prime}&month=${month}&revision=${doc.revision_id}${venue ? `&venue=${encodeURIComponent(venue)}` : ""}`} target="_blank" rel="noreferrer">View this API revision</a></p>
    </>}
    {(!prime || hasAllocations(prime)) && <Panel title="How to read these figures"><div className="space-y-2 text-sm text-muted-foreground">
      {doc?.revenue_basis && <p>{doc.revenue_basis}. This attribution does not change MSC settlement amounts.</p>}
      <p>Borrowing costs apply to original Sky-funded principal, excluding retained and reinvested gains. Where indicated, Spark uses estimated Sky / Savings funding proportions. Unresolved positions without a reviewed estimate retain unavailable costs and net yields.</p>
      <p>Gross yield uses investment revenue before SDE sharing. Net yield uses prime-retained venue revenue after SDE sharing, less allocation borrowing cost; it excludes prime-level adjustments and spread reimbursements. Net is therefore not simply gross minus borrowing cost.</p>
      <p>APY annualizes the selected month’s return using average exposure. It is not a contracted or forecast rate. Monthly returns are available on each allocation page. Cash-recognized revenue can be lumpy.</p>
      <p>These analytics do not replace settlement reports. Known-cost subtotals exclude unresolved rows and prime-level financing adjustments; they should not be read as total ilk borrowing costs. Deferred funding differences are not spread across allocations.</p>
    </div></Panel>}
  </div>;
}
