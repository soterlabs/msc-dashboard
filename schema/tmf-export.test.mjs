import assert from 'node:assert/strict';
import test from 'node:test';
import { spendingCsv, spendingValues, spendingColumns } from '../src/lib/tmf/export.ts';
const row = { period:'2026-10', usds_total:100, usds_buyback:55, usds_to_stakers:45,
 sky_bought:110, usds_for_sky_rewards:45, usds_for_burn:10, usds_buyback_unattributed:0,
 sky_for_rewards:90, sky_for_burn:20, sky_unattributed:0, sky_burn_engine:7,
 sky_burn_protocol:1007 };
test('export matches table values and preserves requested periods and order',()=>{
 const values=spendingValues(row,true);
 assert.deepEqual(values,[100,45,10,45,0,45,10,45,0,110,90,20,0,7]);
 assert.equal(values.length,spendingColumns.length);
 const csv=spendingCsv([row,{...row,period:'2026-09'}],true).trim().split('\n');
 assert.equal(csv.length,3);
 assert.equal(csv[1],`2026-10,${values.join(',')}`);
 assert.ok(csv[2].startsWith('2026-09,'));
});
test('weights use actual spending, and missing attribution remains unattributed',()=>{
 const values=spendingValues({...row,usds_for_burn:undefined},true);
 values.slice(1,9).forEach((value,i)=>assert.ok(Math.abs(value-[0,0,45,55,0,0,45,55][i]) < 1e-10));
 assert.deepEqual(values.slice(10,13),[0,0,110]);
});
test('zero spending has no percentages; unavailable burns are blank, not zero',()=>{
 const empty={...row,usds_total:0,usds_buyback:0,usds_to_stakers:0,sky_bought:0};
 assert.deepEqual(spendingValues(empty,false).slice(5,9),[null,null,null,null]);
 assert.equal(spendingValues(row,false).at(-1),null);
 assert.ok(spendingCsv([row],false).trimEnd().endsWith(','));
 assert.equal(spendingValues({...row,sky_burn_engine:0},true).at(-1),0);
});
test('CSV escapes cells and empty export contains only the header',()=>{
 assert.ok(spendingCsv([{...row,period:'a,"b'}],true).includes('"a,""b"'));
 assert.equal(spendingCsv([],true).trim().split('\n').length,1);
});
test('period percentages are weighted by dollars, not hardcoded TMF settings',()=>{
 const changed={...row,usds_total:200,usds_to_stakers:145};
 assert.deepEqual(spendingValues(changed,true).slice(5,9),[22.5,5,72.5,0]);
});
