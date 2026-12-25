import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedAnswer,aiText} from '../src/ai.js';

const state={
 batting:'India',bowling:'Australia',runs:156,wickets:4,legalBalls:105,
 striker:'Aarav Sharma',nonStriker:'Rohan Verma',bowler:'Finn Morgan',target:191,
 partnership:{runs:41,balls:30},extras:{wides:3,noBalls:1,byes:0,legByes:2},
 battingFigures:{
  'Aarav Sharma':{runs:72,balls:48,fours:7,sixes:2},
  'Rohan Verma':{runs:38,balls:31,fours:3,sixes:1}
 },
 bowlingFigures:{
  'Finn Morgan':{balls:24,runs:29,wickets:3,maidens:0},
  'Jack Turner':{balls:18,runs:22,wickets:1,maidens:0}
 }
};

test('verified answers come from stored figures, not a model',()=>{
 assert.equal(verifiedAnswer('who is the top scorer?',state),'Aarav Sharma is the top scorer with 72 runs from 48 balls.');
 assert.equal(verifiedAnswer('what is the current partnership?',state),'The current partnership is 41 runs from 30 legal balls.');
 assert.equal(verifiedAnswer('what is the current run rate?',state),'The current run rate is 8.91.');
 assert.equal(verifiedAnswer('who has taken the most wickets?',state),'Finn Morgan has taken the most wickets, with 3.');
 assert.equal(verifiedAnswer('what is the target?',state),'The target is 191. 35 runs are required.');
 assert.equal(verifiedAnswer('how many wickets have fallen?',state),'4 wickets have fallen in this innings.');
});

test('the nine supported shapes never return null',()=>{
 for(const q of ['top scorer','current batsman','run rate','wickets','target','runs required','most wickets','partnership','previous over'])
  assert.notEqual(verifiedAnswer(q,state),null,q);
});

test('an unsupported question returns null so the caller may ask a model',()=>{
 assert.equal(verifiedAnswer('how has the momentum shifted this innings?',state),null);
 assert.equal(verifiedAnswer('compare this to the 2011 final',state),null);
});

test('a missing AI key returns the fallback rather than throwing',async()=>{
 const saved=process.env.AI_API_KEY;
 delete process.env.AI_API_KEY;
 const out=await aiText('anything','FALLBACK');
 assert.equal(out,'FALLBACK');
 if(saved!==undefined)process.env.AI_API_KEY=saved;
});

test('a non-JSON error body falls back instead of throwing a parse error',async()=>{
 const savedKey=process.env.AI_API_KEY,savedFetch=globalThis.fetch,savedWarn=console.warn;
 process.env.AI_API_KEY='test-key';
 console.warn=()=>{};
 // Groq returns plain text such as 'Too many requests' on a 429.
 globalThis.fetch=async()=>({ok:false,status:429,text:async()=>'Too many requests' ,json:async()=>{throw Error('Unexpected token')}});
 const out=await aiText('anything','FALLBACK');
 assert.equal(out,'FALLBACK','a rate limit must return the fallback, never throw');
 globalThis.fetch=savedFetch;console.warn=savedWarn;
 if(savedKey!==undefined)process.env.AI_API_KEY=savedKey;else delete process.env.AI_API_KEY;
});

test('a successful JSON response returns the model text',async()=>{
 const savedKey=process.env.AI_API_KEY,savedFetch=globalThis.fetch;
 process.env.AI_API_KEY='test-key';
 globalThis.fetch=async()=>({ok:true,status:200,text:async()=>JSON.stringify({choices:[{message:{content:'FOUR! Driven through the covers.'}}]})});
 assert.equal(await aiText('anything','FALLBACK'),'FOUR! Driven through the covers.');
 globalThis.fetch=savedFetch;
 if(savedKey!==undefined)process.env.AI_API_KEY=savedKey;else delete process.env.AI_API_KEY;
});
