import test from 'node:test';
import assert from 'node:assert/strict';
import {localScreen,screenMessage} from '../src/moderation.js';

test('ordinary cricket chat is allowed',()=>{
 for(const text of ['What a six!','Get in there','That was an incredible over','Kohli is on fire'])
  assert.equal(localScreen(text).allowed,true,text);
});

test('abuse, harassment and threats are blocked',()=>{
 for(const text of ['you are a f***ing idiot','f u c k this','kill yourself','KYS','you slut'])
  assert.equal(localScreen(text).allowed,false,text);
});

test('leetspeak and spacing do not evade the local filter',()=>{
 for(const text of ['sh1t shot','b i t c h','FUUUCK','b4stard'])
  assert.equal(localScreen(text).allowed,false,text);
});

test('links and phone numbers are treated as spam',()=>{
 assert.equal(localScreen('join now https://spam.example').allowed,false);
 assert.equal(localScreen('www.spam.example').allowed,false);
 assert.equal(localScreen('call me on 9876543210').allowed,false);
});

test('empty and over-long messages are rejected',()=>{
 assert.equal(localScreen('').allowed,false);
 assert.equal(localScreen('   ').allowed,false);
 assert.equal(localScreen('a'.repeat(301)).allowed,false);
 assert.equal(localScreen('a'.repeat(300)).allowed,true);
});

test('zero-width characters cannot hide blocked terms',()=>{
 assert.equal(localScreen('f\u200Bu\u200Bc\u200Bk').allowed,false);
});

test('AI failure falls back to the local decision, never to allow-all',async()=>{
 assert.equal((await screenMessage('What a six!',async()=>null)).allowed,true);
 assert.equal((await screenMessage('What a six!',async()=>{throw Error('offline')})).allowed,true);
 const abusive=await screenMessage('you b4stard',async()=>null);
 assert.equal(abusive.allowed,false);
 assert.equal(abusive.source,'local');
});

test('AI can block what the local filter misses, and the source is reported',async()=>{
 const verdict=await screenMessage('you are worthless',async()=>'BLOCK');
 assert.equal(verdict.allowed,false);
 assert.equal(verdict.source,'ai');
 const allowed=await screenMessage('great delivery',async()=>'ALLOW');
 assert.equal(allowed.allowed,true);
});

test('an unrecognised AI verdict does not approve a message',async()=>{
 const verdict=await screenMessage('what a ball',async()=>'I am not sure');
 assert.equal(verdict.allowed,true,'falls back to the local allow decision');
 assert.equal(verdict.source,'local');
});
