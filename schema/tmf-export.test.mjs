import assert from 'node:assert/strict';
import test from 'node:test';
import { spendingCsv, spendingValues, spendingColumns, visibleSpendingIndices } from '../src/lib/tmf/export.ts';
const row = { period:'2026-10', usds_total:100, usds_buyback:55, usds_to_stakers:45,
 sky_bought:110, usds_for_sky_rewards:45, usds_for_burn:10, usds_buyback_unattributed:0,
 sky_for_rewards:90, sky_for_burn:20, sky_unattributed:0, sky_burn_engine:7,
 sky_burn_protocol:1007 };
const values = r => Object.fromEntries(spendingColumns.map((c,i)=>[c.csv,spendingValues(r,true)[i]]));
test('export matches visible table values, including overlapping subtotals',()=>{
 const v=values(row);
 assert.equal(v['Total spending (USDS)'],100);
 assert.equal(v['SKY staking rewards spend (USDS)'],90);
 assert.equal(v['SKY buyback spend (USDS)'],55);
 const csv=spendingCsv([row,{...row,period:'2026-09'}],true).trim().split('\n');
 const indices=visibleSpendingIndices([row]);
 assert.equal(indices.length,16);
 assert.equal(csv[1],`2026-10,${indices.map(i=>spendingValues(row,true)[i]).join(',')}`);
 assert.ok(!csv[0].includes('Unclassified'));
 assert.ok(csv[2].startsWith('2026-09,'));
});
test('unknown columns appear when real attribution is missing',()=>{
 const missing={...row,usds_for_burn:undefined};
 assert.equal(visibleSpendingIndices([missing]).length,spendingColumns.length);
 assert.equal(values(missing)['Unclassified buybacks (USDS)'],55);
 assert.ok(spendingCsv([missing],true).includes('Unclassified buybacks'));
});
test('zero spending has no percentages; unavailable burns are blank, not zero',()=>{
 const empty={...row,usds_total:0,usds_buyback:0,usds_to_stakers:0,sky_bought:0};
 const v=spendingValues(empty,false);
 spendingColumns.forEach((c,i)=>{if(c.percent)assert.equal(v[i],null)});
 assert.equal(spendingValues(row,false).at(-1),null);
 assert.ok(spendingCsv([row],false).trimEnd().endsWith(','));
 assert.equal(spendingValues({...row,sky_burn_engine:0},true).at(-1),0);
});
test('CSV escapes cells and empty export contains only the header',()=>{
 assert.ok(spendingCsv([{...row,period:'a,"b'}],true).includes('"a,""b"'));
 assert.equal(spendingCsv([],true).trim().split('\n').length,1);
});
test('percentages use engine spending while group subtotals overlap',()=>{
 const changed={...row,usds_total:200,usds_to_stakers:145};
 assert.equal(values(changed)['Staking rewards — SKY (%)'],22.5);
 assert.equal(values(changed)['SKY staking rewards spend (USDS)'],190);
});
test('unallocated purchases are not added twice through compatibility fields',()=>{
 const legacy={...row,usds_for_sky_rewards:0,usds_for_burn:0,usds_buyback_unattributed:55,
 sky_for_rewards:0,sky_for_burn:0,sky_unattributed:110,usds_for_accumulation:55,sky_for_accumulation:110};
 const v=values(legacy);
 assert.equal(v['Unallocated purchases (USDS)'],55);
 assert.equal(v['Unclassified buybacks (USDS)'],0);
 assert.equal(v['SKY unallocated'],110);
 assert.equal(v['SKY actually burned (engine)'],7);
});
