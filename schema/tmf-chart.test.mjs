import assert from 'node:assert/strict';
import test from 'node:test';
import { spendingChartRows, spendingPercent } from '../src/lib/tmf/chart.ts';
const row={period:'2026-09',usds_total:100,usds_buyback:55,usds_to_stakers:45,sky_bought:110,
 usds_for_sky_rewards:45,usds_for_burn:10,usds_buyback_unattributed:0,
 sky_for_rewards:90,sky_for_burn:20,sky_unattributed:0,usds_for_accumulation:0,sky_for_accumulation:0};
test('USDS and percent modes retain original amounts and normalize each period independently',()=>{
 const later={...row,period:'2026-10',usds_total:200,usds_to_stakers:145};
 const inputs=[row,later]; const original=structuredClone(inputs);
 const absolute=spendingChartRows(inputs,'usds');const percent=spendingChartRows(inputs,'percent');
 assert.equal(absolute[1].spending.usds_for_sky_rewards,45);
 assert.equal(percent[0].spending.usds_for_sky_rewards,45);
 assert.equal(percent[1].spending.usds_for_sky_rewards,22.5);
 assert.equal(percent[1].usds_for_sky_rewards,45);
 assert.equal(percent[1].usds_total,200);
 for (const r of percent) assert.ok(Math.abs(Object.values(r.spending).reduce((a,b)=>a+b,0)-100)<1e-10);
 assert.deepEqual(inputs,original);
 assert.deepEqual(percent.map(r=>r.period),['2026-09','2026-10']);
});
test('historical accumulation is not doubled; unknown data remains visible',()=>{
 const legacy={...row,usds_for_sky_rewards:0,usds_for_burn:0,usds_buyback_unattributed:55,
 sky_for_rewards:0,sky_for_burn:0,sky_unattributed:110,usds_for_accumulation:55,sky_for_accumulation:110};
 const [r]=spendingChartRows([legacy],'percent');
 assert.ok(Math.abs(r.spending.usds_for_accumulation-55)<1e-10);
 assert.equal(r.spending.usds_buyback_unknown,0);
 const [missing]=spendingChartRows([{...legacy,usds_for_accumulation:undefined}],'percent');
 assert.equal(missing.spending.usds_for_accumulation,0);
 assert.ok(Math.abs(missing.spending.usds_buyback_unknown-55)<1e-10);
});
test('zero-spend periods stay empty; tooltips show no invented percentage',()=>{
 const empty={...row,usds_total:0,usds_buyback:0,usds_to_stakers:0,sky_bought:0};
 assert.ok(Object.values(spendingChartRows([empty],'percent')[0].spending).every(x=>x===0));
 assert.equal(spendingPercent(0,0),'—');
 assert.equal(spendingPercent(45,200),'22.50%');
 assert.equal(spendingPercent(0,100),'0.00%');
});
test('view percentages use the selected group; underlying amounts remain unchanged',()=>{
 const [rewards]=spendingChartRows([row],'percent','rewards');
 assert.deepEqual(rewards.spending,{usds_to_stakers:50,usds_for_sky_rewards:50});
 assert.equal(rewards.usds_total,100);
 const [buybacks]=spendingChartRows([row],'percent','buybacks');
 assert.equal(buybacks.spending.usds_to_stakers,undefined);
 assert.ok(Math.abs(buybacks.spending.usds_for_burn-100*10/55)<1e-10);
 assert.equal(buybacks.usds_for_burn,10);
});
