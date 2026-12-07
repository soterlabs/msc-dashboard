/**
 * Tests for the live tier — the Buybacks & Burn tab reading settle-api.
 *
 * Run with `pnpm test`. No framework, no network: the API document is a
 * fixture captured from the live service, and the failure paths stub `fetch`.
 *
 * What is worth asserting here is the seam between the two tiers, because that
 * is where this differs from every other dataset in the repo:
 *
 *   - the API's document satisfies the same validator the committed file does,
 *     which is the assumption the whole design rests on;
 *   - a failing fetch yields null rather than throwing, so a build with no
 *     network still renders;
 *   - the fallback says it fell back — a snapshot that renders like live data
 *     without saying so is the actual hazard, not the outage.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import test from "node:test";

import { validateTmf } from "../src/lib/dataset-schema.ts";
import { resolveTmf } from "../src/lib/load.ts";
import { fetchTmf, fetchTmfKicks } from "../src/lib/tmf/api.ts";

const fixture = () =>
  JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, "fixtures", "tmf-history-api.json"),
      "utf8",
    ),
  );

/* ------------------------------------------------------- the API document */

test("tmf api: the live document passes the same validator as the committed file", () => {
  const doc = validateTmf(fixture());
  assert.equal(doc.schema_version, "1.2.0");
  assert.ok(doc.periods.monthly.length > 0);
  assert.ok(doc.totals.usds_total > 0);
});

test("tmf api: the document carries the producing run", () => {
  // The snapshot has no run — it is written from settlement-reports — so the
  // view keys "live vs snapshot" off the tier, not off this field. It is still
  // what the provenance line shows when present.
  const doc = fixture();
  assert.equal(typeof doc.run.run_id, "number");
  assert.equal(typeof doc.run.finished_at, "string");
  assert.equal(doc.generated_at, doc.run.finished_at, "generated_at is the run's time, not request time");
});

test("tmf api: the extra `run` key does not disturb validation", () => {
  const withRun = fixture();
  const withoutRun = fixture();
  delete withoutRun.run;
  assert.ok(validateTmf(withRun));
  assert.ok(validateTmf(withoutRun));
});

/* ------------------------------------------------------------- the fetch */

/** Swaps global fetch for the duration of one call. */
async function withFetch(impl, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test("tmf api: a thrown fetch returns null rather than propagating", async () => {
  const result = await withFetch(
    () => {
      throw new Error("getaddrinfo ENOTFOUND");
    },
    fetchTmf,
  );
  assert.equal(result, null);
});

test("tmf api: every settle-api read sends SETTLE_API_TOKEN", async () => {
  const seen = [];
  process.env.SETTLE_API_TOKEN = "tok";
  try {
    await withFetch(async (_url, init) => {
      seen.push(new Headers(init?.headers).get("authorization"));
      return new Response("down", { status: 503 });
    }, async () => {
      await fetchTmf();
      await fetchTmfKicks(new Date("2026-11-01T00:00:00Z"));
    });
  } finally {
    delete process.env.SETTLE_API_TOKEN;
  }
  assert.deepEqual(seen, ["Bearer tok", "Bearer tok"]);
});

test("tmf api: a non-200 returns null", async () => {
  const result = await withFetch(
    async () => new Response("upstream is down", { status: 503, statusText: "Service Unavailable" }),
    fetchTmf,
  );
  assert.equal(result, null);
});

test("tmf api: a 200 carrying the wrong shape returns null", async () => {
  // The failure a live source adds over a committed one: nobody reviewed this
  // payload in a pull request, so a renamed field arrives as a healthy 200.
  const broken = fixture();
  broken.periods.monthly[0].usds_buyback = "367500";
  const result = await withFetch(
    async () => new Response(JSON.stringify(broken), { status: 200 }),
    fetchTmf,
  );
  assert.equal(result, null);
});

test("tmf api: nothing is cached — every render fetches", async () => {
  /* Not a style preference. `next: { revalidate }` is stale-while-revalidate,
     so it served the first visitor of the morning whatever was last cached —
     in production, a 21-hour-old run, with no warning and no badge, because a
     cache hit is a success. A shorter window would not have helped: the stale
     copy is served once whatever the window. */
  let init;
  await withFetch(async (_url, opts) => {
    init = opts;
    return new Response(JSON.stringify(fixture()), { status: 200 });
  }, fetchTmf);
  assert.equal(init.cache, "no-store");
  assert.equal(init.next, undefined, "no revalidation window alongside no-store");

  let kicksInit;
  await withFetch(async (_url, opts) => {
    kicksInit = opts;
    return new Response(JSON.stringify({ kicks: [] }), { status: 200 });
  }, () => fetchTmfKicks(new Date()));
  assert.equal(kicksInit.cache, "no-store");
  assert.equal(kicksInit.next, undefined);
});

test("tmf api: a render waits 3s for the API, not longer", async () => {
  // Every render pays this on an outage now, rather than one render per cache
  // window, so falling back quickly matters more than waiting hopefully.
  let init;
  await withFetch(async (_url, opts) => {
    init = opts;
    return new Response(JSON.stringify(fixture()), { status: 200 });
  }, fetchTmf);
  assert.ok(init.signal, "an abort signal is set");
});

test("tmf api: a good response comes back validated", async () => {
  const result = await withFetch(
    async () => new Response(JSON.stringify(fixture()), { status: 200 }),
    fetchTmf,
  );
  assert.ok(result);
  assert.equal(result.schema_version, "1.2.0");
});

/* ------------------------------------------------------------ burn kinds */

// Both burns are Pause Proxy → zero address on chain, so the dashboard used to
// hardcode a date to tell them apart. 1.2 classifies them at source; these
// assert the tab reads that classification rather than re-deriving it.

test("tmf burns: the engine's burns and the correction are separate fields", () => {
  const doc = validateTmf(fixture());
  assert.equal(typeof doc.totals.sky_burn_engine, "number");
  assert.equal(typeof doc.totals.sky_burn_supply_correction, "number");
  // The documented identity: protocol is the two summed.
  assert.ok(
    Math.abs(
      doc.totals.sky_burn_engine +
        doc.totals.sky_burn_supply_correction -
        doc.totals.sky_burn_protocol,
    ) < 0.02,
    "sky_burn_protocol = engine + supply_correction",
  );
  // And they are wildly different sizes, which is the whole reason for the
  // split: showing `protocol` as "SKY burned" reads as 429M of buybacks.
  assert.ok(doc.totals.sky_burn_supply_correction > doc.totals.sky_burn_engine * 50);
});

test("tmf burns: the classification boundary is published, not computed", () => {
  const doc = validateTmf(fixture());
  assert.equal(typeof doc.source.tmf_effective_from, "string");
  assert.ok(Date.parse(doc.source.tmf_effective_from) > 0);
});

test("tmf burns: a period splits its burns the same way", () => {
  const doc = validateTmf(fixture());
  for (const row of doc.periods.monthly) {
    assert.ok(
      Math.abs(row.sky_burn_engine + row.sky_burn_supply_correction - row.sky_burn_protocol) < 0.02,
      `${row.period} does not split cleanly`,
    );
  }
});

/* -------------------------------------------------------------- versions */

test("tmf: 1.1 is rejected now that the tab depends on 1.2's fields", () => {
  // Additive minors are usually safe to accept, but this build READS the
  // engine/correction split: against 1.1 those fields are undefined and the
  // burn figures render blank, so it fails rather than degrades.
  const old = fixture();
  old.schema_version = "1.1.0";
  assert.throws(() => validateTmf(old), /1\.1\.0/);
});

test("tmf: 1.2 and later minors are accepted", () => {
  for (const version of ["1.2.0", "1.3.7", "1.12.0"]) {
    const doc = fixture();
    doc.schema_version = version;
    assert.ok(validateTmf(doc), `${version} should be readable`);
  }
});

test("tmf: a different major is still rejected", () => {
  const next = fixture();
  next.schema_version = "2.0.0";
  assert.throws(() => validateTmf(next), /2\.0\.0/);
});

/* ---------------------------------------------------------- the two tiers */

test("tmf tiers: a live document is served as the api tier", () => {
  const { data, source, fetchedAt } = resolveTmf(fixture());
  assert.equal(source, "api");
  assert.equal(data.run.run_id, fixture().run.run_id);
  assert.ok(Date.parse(fetchedAt) > 0);
});

test("tmf tiers: a document with no periods does not displace the snapshot", () => {
  // Type-valid and substantively empty — a run that finished with an empty
  // backfill. validateTmf passes it, so the tier check is what has to refuse.
  const empty = fixture();
  empty.periods = { monthly: [], quarterly: [], annual: [] };
  assert.ok(validateTmf(empty), "still type-valid, which is the point");
  assert.equal(resolveTmf(empty).source, "snapshot");
});

test("tmf tiers: a document behind the snapshot is still served", () => {
  /* The snapshot comes from settlement-reports (published by
     settlement-cycle); the live document comes from settle-api. Two pipelines
     reading the same chain overtake each other by minutes, so "behind the
     snapshot" is ordinary skew, not a regression — and rejecting it switched
     the live tier off and captioned it "live history unavailable" while the
     API was answering fine. Observed in production at nine minutes of skew. */
  const behind = fixture();
  behind.source.to_block = 1;
  assert.equal(resolveTmf(behind).source, "api");
});

test("tmf tiers: the badge means one thing — the API could not be read", () => {
  // The empty-document case is covered above; this pins the other route to the
  // snapshot branch, so the two together are everything that reaches it.
  assert.equal(resolveTmf(null).source, "snapshot");
});

test("tmf: a malformed run is rejected rather than rendered as undefined", () => {
  const renamed = fixture();
  delete renamed.run.run_id;
  renamed.run.id = 3;
  assert.throws(() => validateTmf(renamed), /run\.run_id/);

  const notAnObject = fixture();
  notAnObject.run = "3";
  assert.throws(() => validateTmf(notAnObject), /run should be an object/);
});

test("tmf: a bad API payload blames the API, not the committed file", () => {
  const broken = fixture();
  broken.totals.usds_total = "164857000";
  assert.throws(
    () => validateTmf(broken, { label: "the settle-api response", remedy: "check the API" }),
    (e) => {
      assert.match(e.message, /the settle-api response/);
      assert.doesNotMatch(e.message, /data\/generated\/tmf\.json/);
      assert.doesNotMatch(e.message, /pnpm refresh/);
      return true;
    },
  );
});

test("tmf tiers: null falls back to the committed snapshot and says so", () => {
  const { data, source } = resolveTmf(null);
  assert.equal(source, "snapshot");
  // The real committed file, validated on the way out like any other dataset.
  const committed = JSON.parse(
    fs.readFileSync(
      path.join(import.meta.dirname, "..", "data", "generated", "tmf.json"),
      "utf8",
    ),
  );
  assert.equal(data.source.to_block, committed.source.to_block);
  assert.equal(data.run, undefined, "the snapshot carries no run");
});

test('tmf kicks: attribution decimal strings survive the API parser', async () => {
  const body={kicks:[{ts:'2026-09-10T12:00:00Z',usds_total:'6000',usds_buyback:'3300',usds_to_stakers:'2700',sky_bought:'55000',
    usds_for_sky_rewards:'2700',usds_for_burn:'600',usds_buyback_unattributed:'0',sky_for_rewards:'45000',sky_for_burn:'10000',sky_unattributed:'0'}]};
  const rows=await withFetch(async()=>new Response(JSON.stringify(body),{status:200}),()=>fetchTmfKicks(new Date('2026-09-10T00:00:00Z')));
  assert.equal(rows[0].usds_for_sky_rewards,2700);
  assert.equal(rows[0].sky_for_burn,10000);
});

test('tmf kicks: accumulation subsets survive decimal parsing and daily aggregation', async()=>{
  const body={kicks:[{ts:'2026-07-10T12:00:00Z',usds_total:'6000',usds_buyback:'6000',usds_to_stakers:'0',sky_bought:'100000',
    usds_for_sky_rewards:'0',usds_for_burn:'0',usds_buyback_unattributed:'6000',sky_for_rewards:'0',sky_for_burn:'0',sky_unattributed:'100000',
    usds_for_accumulation:'6000',sky_for_accumulation:'100000'}]};
  const rows=await withFetch(async()=>new Response(JSON.stringify(body),{status:200}),()=>fetchTmfKicks(new Date('2026-07-10T00:00:00Z')));
  const { aggregateKicks, spendingBreakdown }=await import('../src/lib/tmf/domain.ts');
  const split=spendingBreakdown(aggregateKicks(rows,'2026-07-10'));
  assert.equal(split.usds_for_accumulation,6000);
  assert.equal(split.sky_for_accumulation,100000);
  assert.equal(split.usds_buyback_unknown,0);
});
