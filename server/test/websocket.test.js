import test from 'node:test';import assert from 'node:assert/strict';
test('event replay deduplicates and orders sequences',()=>{const replay=[{seq:2},{seq:3}],buffer=[{seq:3},{seq:4}],seen=new Set();const merged=[...replay,...buffer].sort((a,b)=>a.seq-b.seq).filter(e=>!seen.has(e.seq)&&seen.add(e.seq));assert.deepEqual(merged.map(e=>e.seq),[2,3,4])});
import {bucketForRuns,predictionPoints} from '../src/predictions.js';
test('prediction buckets cover all boundaries',()=>{assert.deepEqual([0,5,6,10,11,20].map(bucketForRuns),[0,0,1,1,2,2])});
test('prediction scoring awards exact, adjacent and wrong buckets',()=>{for(let a=0;a<3;a++)for(let b=0;b<3;b++)assert.equal(predictionPoints(a,b),a===b?10:Math.abs(a-b)===1?3:0)});
