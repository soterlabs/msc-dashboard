# msc-dashboard

Dashboard for Sky prime-agent accounting: distribution rewards, supply-side
revenues, and payments to primes. Next.js, deployed on Railway.

- dev — https://dev.settle.soterlabs.com
- production — https://settle.soterlabs.com

## Access

Every page needs the dashboard password (`DASHBOARD_PASSWORD`); visitors get
`/login`, which sets a 30-day session cookie. Scripts can send the password with
Basic auth (`curl -u x:$DASHBOARD_PASSWORD`). In production with no
`DASHBOARD_PASSWORD` the site answers 503; `pnpm dev` without it is open. Ten
wrong passwords in ten minutes from one address lock that address out for the
rest of the window. Rotating the password signs everyone out. See
`src/proxy.ts` and `src/lib/login-gate.ts`.

settle-api requires a token on every route but `/healthz`: set
`SETTLE_API_TOKEN` (server-side only) and every read sends it as
`Authorization: Bearer`.

## Refresh and build are separate

This is the thing to understand before changing anything here.

```
  REFRESH  (network, on demand)          BUILD  (offline, deterministic)
  ───────────────────────────────        ─────────────────────────────────
  pnpm refresh                           pnpm build
    ├─ clones the private source repos     └─ reads data/generated/*.json
    ├─ parses xlsx / md / csv                 as committed. No network.
    └─ writes data/generated/*.json
         ↓
       git commit  →  reviewed in a PR
```

A data change therefore arrives as **a reviewable diff**, not as something that
appears at deploy time. Two consequences worth knowing:

- **A build never fetches anything.** It cannot break because someone changed a
  spreadsheet upstream, and it reproduces from a checkout alone. Deploys need no
  `GITHUB_TOKEN`.
- **Deploying does not refresh the numbers.** They are whatever was last
  refreshed and committed. `git log data/generated/` tells you when that was.

Before this split, `prebuild` ran the refresh on every deploy. A new directory
in the `settlement-reports` repo then broke five consecutive deploys over four
days, silently, because both environments kept serving their last good build.

## Two tiers

Most of this dashboard is settled data: written by a refresh, committed, and
read by an offline build. One dataset is not, because it has no monthly
settlement to hang a refresh off — the buyback series moves daily.

| Tier | Source | Freshness | Datasets |
| --- | --- | --- | --- |
| settled | committed JSON, offline build | monthly, in a reviewed PR | `dr`, `ssr`, `sky-total`, `prime` |
| live | settle-api, fetched server-side per render, falling back to the committed snapshot | hourly | `tmf` (Buybacks & Burn) |

**The settled tier is unchanged and stays that way.** Its loaders do not fetch;
a build still reproduces from a checkout alone. The split below — refresh
writes, build reads — describes it exactly as before.

The live tier adds one thing and keeps everything else: `loadTmf()` asks
settle-api first (`src/lib/tmf/api.ts`, fetched fresh per render) and validates the
response with the same `validateTmf` the committed file goes through, because a
payload nobody reviewed in a pull request deserves more checking, not less. Any
failure — unreachable, non-200, timeout, a field renamed upstream — logs a
warning and falls back to `data/generated/tmf.json`. **A build with no network
therefore still succeeds**, rendering the snapshot.

Its route renders per request (`dynamic = "force-dynamic"`) and its fetches are
`no-store`. Both were caching decisions that had to go the same way: a
prerendered route served the previous render, and a revalidated fetch is
stale-while-revalidate, which serves the last cached copy once however old it
is. On a page nobody opens overnight that meant the first visitor of the
morning got yesterday's figures — observed in production as a 21-hour-old run,
with no warning, because a cache hit looks like a success.

So the tab costs about 400 kB and half a second per view, and is never older
than the API's own document. `React.cache()` collapses the reads within one
render, so it is one call each per request.

Two lags are visible on that tab and only one is ever actionable. `source.to_ts`
trails the clock by roughly 100 minutes because the extractor stops at the
latest finalized block; the run's own timestamp trails it by the cron cadence.
The provenance line shows the age of both, so "finality is behind" reads
differently from "the pipeline is behind".

The burn figures on that tab are the **engine's own** — `sky_burn_engine`,
classified upstream since schema 1.2. `sky_burn_protocol` sums those with the
426,292,860 SKY the 2025-06-30 executive retired to correct supply created in
the MKR→SKY conversion, which is 150× the engine's total and would read as
buybacks; it is named in a footnote instead, driven by
`sky_burn_supply_correction`.

Both are Pause Proxy → zero-address burns on chain, so nothing in the raw data
separates them. The dashboard used to assert the split with a hardcoded date;
it now reads the API's classification and holds no date of its own.
`source.tmf_effective_from` is shown to *explain* the boundary, never to
recompute it. The validator requires **1.2 or later** for that reason: against
1.1 those fields are absent and the burn figures would render blank.

The tab's **daily** granularity and its last-24-hours card are aggregated from
that API's per-kick endpoint, not from the history document — which publishes
monthly, quarterly and annual only. Daily therefore covers a rolling 90-day
window rather than the whole series, and says so on the chart. If that call
fails the daily option disappears and the card reads "—"; the rest of the tab
is unaffected, because every other figure comes from the document.

The snapshot is a fallback for **not being able to read the API**, and nothing
else — it does not compete with the live document on freshness. It comes from
settlement-reports, published by settlement-cycle, which is a different pipeline
from settle-api reading the same chain on its own cadence, so the two overtake
each other by minutes as a matter of course.

The tab says which one it is showing: a provenance line reading "Data through
… (2h 14m ago) · block …", and when it fell back, a badge reading "Totals from
the last published snapshot — live history unavailable". A stale figure that
looks live is the failure worth preventing; an outage that is visible is not.

## Commands

| | |
| --- | --- |
| `pnpm dev` | dev server |
| `pnpm build` / `pnpm start` | production build / serve. Offline. |
| `pnpm refresh` | rebuild all datasets from source. Needs network and access to the private repos. |
| `pnpm refresh -- --only=dr,ssr` | rebuild just those, cloning only the repos they need. |
| `pnpm refresh:sky-total` | rebuild `sky-total.json` from `settlement-reports` only. Needs network. |
| `pnpm refresh:tmf` | rebuild `tmf.json` (Smart Burn Engine) from `settlement-reports` only. Needs network. |
| `pnpm refresh:prime` | rebuild `prime.json` from the local CSVs only. Offline. |
| `pnpm fetch-prime-payments` | pull new payments from Dune into `data/prime/payments.csv`. Needs `DUNE_API_KEY`. |
| `pnpm test` | validator tests (`node:test`, nothing to install) |
| `pnpm lint` | eslint |

`pnpm refresh` clones over SSH by default, or over HTTPS if `GITHUB_TOKEN` is
set. Point `SETTLE_DR_DUNE_DIR` / `SETTLEMENT_CYCLE_DIR` / `SETTLEMENT_REPORTS_DIR`
at existing checkouts to skip cloning.

Datasets fail independently: an upstream report format change breaks one parser
while the others are fine, and `--only=` is how the unaffected ones keep moving
until it is fixed. Nothing is ever half-written — every selected dataset is
parsed before any file is replaced.

## Which tabs are shown

Three tabs sit behind feature flags and are **hidden unless switched on**
(`src/lib/flags.ts`, see `.env.example`):

| Variable | Tab |
| --- | --- |
| `NEXT_PUBLIC_SHOW_SKY_TOTAL_NET_REVENUE` | Sky Net Revenue |
| `NEXT_PUBLIC_SHOW_BUYBACKS` | Buybacks & Burn |
| `NEXT_PUBLIC_SHOW_PRIME_PAYMENTS` | Prime Payments |

Set either to `true` (or `1`) to show its tab; anything else, unset included,
hides it. Hidden means hidden, not merely unlinked: a flagged-off tab's route
404s and its loader is never called, so those numbers reach neither the page nor
the payload.

The values are inlined at **build** time (they must be, to reach a client
component), so flipping one on Railway takes a redeploy, not a restart.

## Where the data lives

```
data/
  dr/                     hand-maintained — see its README
    l2-addresses.csv        L2 sUSDS addresses behind ref code 10001
  prime/                  hand-maintained — see its README
    payments.csv            one row per on-chain payment to a prime
    wallets.csv             address → name + category
  generated/              machine-written, committed — see its README
    dr.json  ssr.json  sky-total.json  tmf.json  prime.json
```

Sources of truth:

| Dataset | From |
| --- | --- |
| `dr.json` | `soterlabs/settle-dr-dune` **at the commit settlement-cycle pins** → `hypersync-results/dr_comparison_hypersync.xlsx` (amounts) + `py/drhs/revenue/rates.py` (reward schedule) |
| | `soterlabs/settlement-cycle` → `config/dr_ref_codes.yaml` (ref code → prime) |
| | `data/dr/l2-addresses.csv` in this repo |
| `ssr.json` | `soterlabs/settlement-reports` → `reports/<partner>/<month>/` |
| `sky-total.json` | `soterlabs/settlement-reports` → `reports/sky_total/<month>/summary.md` |
| `tmf.json` | `soterlabs/settlement-reports` → `reports/tmf/data/sbe_history.json` |
| `prime.json` | `data/prime/*.csv` in this repo, fed by a Dune query |

`settlement-reports` is `settlement-cycle`'s publish target: `reports/<partner>/
<month>/` there is byte-identical to `settlements/<partner>/<month>/` in the
cycle repo, and it carries only the reports. That is why the SSR datasets read
the small published mirror while DR reads one config file from the cycle repo
itself — the ref-code attribution has no published copy.

### Why DR takes three sources

Until July 2026 it took one: the Dune workbook's `Summary` tab carried the
amounts, the `group` column that attributed each ref code to a prime, a rates
tab and an L2 address list. The pipeline was then rebuilt on HyperSync and that
workbook is flat — no `Summary`, no `group`, no rates, no addresses. So each
piece now comes from wherever it actually lives: attribution from the config the
settlement itself reads, rates from the pipeline's own schedule (which is how
the dashboard picked up the 2026-07-09 cut of XR from 0.5% to 0.2%), and the
address list from a frozen copy in this repo.

### Why DR follows a pinned commit

`settle-dr-dune` is a submodule of `settlement-cycle`, and a settlement is
computed from the commit pinned at the time it ran. The refresh reads that
pin — `git ls-tree HEAD settle-dr-dune` in the cycle checkout — and fetches
exactly that commit, rather than the pipeline repo's own HEAD.

The pipeline keeps moving between settlements. On 2026-09-07 its HEAD carried a
ref code (`3006`) that no settlement had attributed yet, so a refresh from HEAD
failed the attribution guard outright; had it not, the DR tab would have been
showing amounts the August settlement never paid, next to an SSR tab that read
the settled ones. Following the pin is what keeps the two agreeing by
construction rather than by luck of timing.

`SETTLE_DR_DUNE_DIR` overrides this — the checkout it points at is used as-is,
at whatever revision it happens to be on.

`SETTLEMENT_CYCLE_DIR` therefore decides the DR revision too, when
`SETTLE_DR_DUNE_DIR` is not also set: the pin is read from whatever branch that
checkout is on. The refresh prints the commit it resolved, so the log says which
one was used.

## Sky total spans two methodologies

`sky_total` changed definition mid-series. Closed months are not *converted* to
the newer basis — each keeps the reading it was published under — though their
figures do get restated upstream when the methodology behind that reading
changes (the 2026-08-06 execution-month re-bucketing moved every Jan–Jun
month's Sky Net Revenue, and the refresh reflected it):

| Months | Basis | The month carries |
| --- | --- | --- |
| Jan–Jun 2026 | buffer | the settlement that **executed** in it — so the previous cycle's revenue |
| Jul 2026 → | accrual | the revenue **earned** in it, paid at the settlement that follows |

`SkyTotalReport.basis` says which reading a month is on, and the view labels
every column with it. The two do not add up: summing across the boundary either
counts a cycle twice or skips one, which is why that tab headlines the latest
month rather than a running total.

## Prime Agent Revenues

Settlement Revenues and Distribution Rewards share `/prime-agent-revenues`.
The overview ends with the full distribution rewards summary and rate tables.
The sidebar always lists the primes with settlement reports, with no nested
collapse toggle. Each prime page is headed `Prime breakdown: <name>` and keeps
its demand-side, supply-side and Sky-side accounting statements.

The final section reuses the ref-code ledger, sliced on the server by the
prime's DR group and selected settlement month (`src/lib/dr/scope.ts`). Its
monthly values, totals, token details, token filters and CSV export all use that
slice. Changing the month resets the ledger filters and expansion. A prime without DR shows an empty ledger, never another month's data.
The month picker and generated routes use the union of settlement months and
months with reported DR for that prime. DR-only months show the ledger with an
explicit settlement-unavailable message; they do not invent zero settlement
figures. Months present in neither source still 404.

The ledger is labelled calculated DR, while the prime statement uses settled
DR. A comparison above the ledger shows both full-month amounts and their
difference when they disagree (for example, Keel in August 2026). Interactive
ledger filters do not change this comparison or the published settlement total.
Skybase stays in the overview summary but has no prime settlement link.
The layout reads SSR to derive the navigation names; it passes only those names
and keys to the shared shell, not the report dataset.

## URLs

Every view has one, so it can be sent to someone:

| | |
| --- | --- |
| `/prime-agent-revenues#distribution-rewards` | distribution reward summary, below the revenue overview |
| `/prime-agent-revenues#distribution-rates` | distribution reward rates |
| `/prime-agent-revenues` | all primes |
| `/prime-agent-revenues/grove` | Grove, its latest settlement |
| `/prime-agent-revenues/grove/2026-08` | Grove, August |
| `/sky-total/2026-08` | that month's waterfall; bare `/sky-total` is the latest |
| `/buybacks` | buybacks and burn, monthly; `/quarterly` and `/annual` regroup it |
| `/prime-payments` | the payments ledger |

`src/lib/routes.ts` is the one place these are spelled: the route segments, the
sidebar links and the views' drill-downs all read it, because a slug typed
twice is a 404 nobody notices until they share the link.

**Navigation only.** The URL carries which report, prime, month and ref code —
not the filters, sort or search, which are how a page is being read rather than
which page it is, and would otherwise rewrite history on every keystroke.

**A month is optional and pinned.** `/prime-agent-revenues/grove` keeps working
as months are added; `/prime-agent-revenues/grove/2026-08` keeps showing August.
The former `/supply-side-revenues/…` and `/settlement-revenues/…` paths redirect here (`next.config.ts`). Legacy `/distribution-rewards` links redirect to the merged report; prime-owned ref-code links open the latest month containing that code, with its token details expanded. Row selection is stored in a `#ref-code-<code>` fragment so copied links and browser Back/Forward preserve it.
A month without settlement or DR data for that prime 404s. Osero's January
2026 page is valid because it has DR, and explicitly says no settlement report
has been published for that month.

**A hidden report has no address.** With its flag off, the route 404s and its
loader is never called, so the tab being unreachable and its numbers being
absent stay the same fact.

## How the app reads it

Each route's `page.tsx` is a server component: it reads the files it needs
from `data/generated/` through `src/lib/load.ts` and hands it to its view
through the matching provider, which the view reads with `useDr()` / `useSsr()`
/ `useSkyTotal()` / `usePrime()`. The loaders use `node:fs`, so importing one
from a client component fails the build on purpose — the datasets are not meant
to be part of the browser bundle.

Because a route sends only its own report data, opening Prime Payments no longer
ships the DR, SSR and Sky Total numbers with it; before the routes there was one
page and every payload carried all four.

The pages are statically prerendered — including one per prime and month, from `generateStaticParams` — so the numbers are fixed at build time.

`src/lib/dataset-schema.ts` validates each dataset against its TypeScript type
on load and **fails the build** naming the offending field. That matters because
JSON gives no compile-time guarantee: a number arriving as a string would
otherwise render silently wrong, and `sum()` concatenates rather than adds.

```
src/lib/
  dr/{types,domain}.ts       one directory per report section
  ssr/{types,domain}.ts
  sky-total/types.ts
  prime/{types,domain}.ts
  load.ts                    server-only reads of data/generated/
  dataset-schema.ts          runtime validation of those files (+ .test.ts)
  format.ts  links.ts        formatting and block-explorer URLs (+ links.test.ts)
  utils.ts
```

Domain selectors take their dataset as the first argument — they hold no module
state, which is what lets client components use them without pulling the data in.

## Adding data

- **A new prime payment** — usually `pnpm fetch-prime-payments`, then fill in the
  hand-maintained columns. See `data/prime/README.md`.
- **A new prime wallet** — add a row to `data/prime/wallets.csv`. An unregistered
  wallet on a transfer fails the refresh rather than defaulting to a category.
- **A new SSR partner** — add it to `SSR_KNOWN_PARTNERS` in
  `scripts/generate-data.mjs`, `SSR_PARTNER_META` in `src/lib/ssr/domain.ts`, and
  `SSR_PARTNERS` in `src/lib/dataset-schema.ts`. A protocol-wide aggregate that
  is not a partner goes in `SSR_NON_PARTNER_DIRS` instead.
- **A new sky_total month** — publish `reports/sky_total/<month>/summary.md` in
  `settlement-reports`, then `pnpm refresh:sky-total`. Picked up automatically;
  the parser reconciles the waterfall against the report's own headline and fails
  if it drifts by over a cent.
- **A new payment label** — add it to `LABEL_KINDS` in
  `schema/prime-payments.mjs` with the `Kind` it implies.

Each of these fails loudly if skipped, which is deliberate.

## Daily Revenue — September allocation revenue

`NEXT_PUBLIC_SHOW_DAILY_REVENUE=true` enables the September 2026 supply-side
allocation-revenue report. It is enabled on Railway **dev** and disabled on **production**.
The flag is evaluated before any API read and is inlined at build time. The
route returns 404 when disabled. No settled-data loader or refresh changes.

The shareable route hierarchy is `/daily-revenue/2026-09`,
`/daily-revenue/2026-09/<prime>`, and
`/daily-revenue/2026-09/<prime>/<venue-id>`. The bare route and the previous
prime-first routes redirect into it. Other months are deliberately unsupported.

The metric is the sum of eligible `venue_breakdown[].revenue` rows: revenue
attributable to the prime after SDE sharing, including the row's external income,
and before prime-level borrowing costs. It does not use
`prime_agent_revenue`, add `external_revenue` again, or include demand-side
rewards and fees. Rows marked `hide_per_venue_pnl` are excluded and disclosed
as position tracking only.

API allocation observations are month-to-date. The daily chart differences
consecutive September snapshots, with September 1 measured from zero. Missing
snapshots or allocation membership remain gaps; the code never differences
across a missing day, forward-fills, or sums MTD endpoints. A six-prime total is
shown only at a cutoff where all six prime aggregates are complete.

The source is settle-api (`SETTLE_API_URL`, with `SETTLE_API_TOKEN`, with the same
`NEXT_PUBLIC_SETTLE_API_URL` fallback as buybacks). The pipeline runs daily at
20:17 UTC through the prior completed day. Being behind yesterday before that
run or while official reference rates are pending is distinct from a failed
attempt. Available primes remain visible when another prime fails.

`src/lib/daily-revenue/api.ts` keeps up to 96 validated responses per process,
respects API max-age (at most 300 seconds), and uses ETag revalidation after
expiry. Revalidation completes before rendering; errors may retain the last
successful response with an explicit cached/as-of label. A restart clears that
cache. Cold outages and missing estimates are shown as unavailable; no fixture
or monthly settlement is substituted. There is no browser polling or backend
compute trigger.

Decimal API strings use `decimal.js`; arithmetic never passes through JS
`Number`. Conversion to `Number` happens only at the Recharts boundary.
Monetary display is rounded to cents, with exact source values in tooltips.
Live-response fixtures captured on 2026-09-16 live under
`schema/fixtures/daily-revenue`; they are never production fallbacks.

### Monthly allocation borrowing costs and yields

The **Yields per venue** page under **Prime Agent Revenues** reads the settlement API's monthly
allocation endpoint on the server. It is independent of the daily-revenue flag. The default month is September.
The initial published coverage is **August 2026, Spark and Grove**; unavailable
months/primes are shown as missing, never as zero. Completed 2026 months can be
selected. Shareable routes include:

- `/prime-agent-revenues/yields/2026-08`
- `/prime-agent-revenues/yields/2026-08/spark`
- `/prime-agent-revenues/yields/2026-08/spark/S18`

Monthly borrowing costs use Sky-funded principal, excluding gains. Unresolved
Savings-funded mixtures have null costs and net yields. Gross APY uses gross
investment revenue; net APY uses prime-retained revenue after SDE less borrowing
costs, excluding prime-level adjustments. Monthly returns and exposure/principal
are shown on allocation detail pages. No costs or yields are recomputed in the
browser, and no dashboard request starts a backfill.

Reads use the same server/public URL settings and bounded ETag cache as daily
revenue. Stale responses retain their verification timestamp and are labelled.
Each detail/table page links to its exact API revision. Known-cost subtotals are
partial allocation analytics, not total ilk financing costs or settlement figures.

Old `/monthly-allocations/...` URLs redirect to the matching yields page.
Links from a prime settlement retain its selected month and prime.
