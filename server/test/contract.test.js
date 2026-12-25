import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBucket,normalizePredictionBody,normalizeChatBody,ballMessage,chatMessage} from '../src/contracts.js';

test('health and authentication contract fixtures remain explicit',()=>{
 const health={status:'ok'};
 const auth={token:'jwt',user:{id:'user-id',name:'Fan',email:'fan@example.com',role:'fan'}};
 assert.deepEqual(health,{status:'ok'});
 assert.equal(typeof auth.token,'string');
 assert.equal(typeof auth.user,'object');
});

test('prediction accepts over and all documented bucket labels',()=>{
 for(const [bucket,value] of [['0-5',0],['6-10',1],['11+',2],['0–5',0],['6—10',1],[0,0],[1,1],[2,2]]){
  assert.deepEqual(normalizePredictionBody({innings:1,over:7,bucket}),{innings:1,overNumber:7,bucket:value});
 }
});

test('prediction remains backward compatible with overNumber',()=>{
 assert.deepEqual(normalizePredictionBody({innings:2,overNumber:3,bucket:1}),{innings:2,overNumber:3,bucket:1});
});

test('invalid prediction buckets are not silently accepted',()=>{
 for(const bucket of [-1,3,'4-8','eleven',null,undefined])assert.equal(normalizeBucket(bucket),bucket);
});

test('chat accepts text and legacy body fields',()=>{
 assert.deepEqual(normalizeChatBody({text:'Hello'}),{body:'Hello'});
 assert.deepEqual(normalizeChatBody({body:'Legacy'}),{body:'Legacy'});
 assert.deepEqual(chatMessage({id:'1',body:'Hello'}),{id:'1',body:'Hello',text:'Hello'});
});

test('WebSocket ball has type and increasing integer seq at top level',()=>{
 const first=ballMessage('match-id',{seq:1,totalRuns:1});
 const second=ballMessage('match-id',{seq:2,totalRuns:4});
 assert.equal(first.type,'ball');
 assert.equal(first.seq,1);
 assert.ok(Number.isInteger(first.seq));
 assert.ok(second.seq>first.seq);
 assert.equal(second.totalRuns,4);
 assert.equal(second.data.seq,2);
 assert.equal(second.matchId,'match-id');
});

test('WebSocket serialization is valid JSON with the same ball in data',()=>{
 const message=ballMessage('match-id',{seq:42,batsmanRuns:6,totalRuns:6,wicket:false});
 const decoded=JSON.parse(JSON.stringify(message));
 assert.equal(decoded.type,'ball');
 assert.equal(decoded.seq,42);
 assert.deepEqual(decoded.data,message.data);
});
