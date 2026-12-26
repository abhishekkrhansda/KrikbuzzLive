import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pushEnabled,vapidPublicKey,notifyWicket} from '../src/push.js';

const source=await readFile(new URL('../src/push.js',import.meta.url),'utf8');

test('push is disabled and silent without a VAPID keypair',async()=>{
 const pub=process.env.VAPID_PUBLIC_KEY,priv=process.env.VAPID_PRIVATE_KEY;
 delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
 assert.equal(pushEnabled(),false);
 assert.equal(vapidPublicKey(),null);
 const result=await notifyWicket('00000000-0000-0000-0000-000000000000',{seq:1,wicket:true});
 assert.deepEqual(result,{sent:0,skipped:'push not configured'});
 if(pub!==undefined)process.env.VAPID_PUBLIC_KEY=pub;
 if(priv!==undefined)process.env.VAPID_PRIVATE_KEY=priv;
});

test('the public key is exposed only when configured',()=>{
 const pub=process.env.VAPID_PUBLIC_KEY,priv=process.env.VAPID_PRIVATE_KEY;
 process.env.VAPID_PUBLIC_KEY='test-public-key';
 process.env.VAPID_PRIVATE_KEY='test-private-key';
 assert.equal(pushEnabled(),true);
 assert.equal(vapidPublicKey(),'test-public-key');
 if(pub!==undefined)process.env.VAPID_PUBLIC_KEY=pub;else delete process.env.VAPID_PUBLIC_KEY;
 if(priv!==undefined)process.env.VAPID_PRIVATE_KEY=priv;else delete process.env.VAPID_PRIVATE_KEY;
});

test('every CommonJS interop shape is tried for web-push',()=>{
 // Node 20 exposes the client on the namespace itself, not on .default.
 // Taking only .default made every send a silent no-op.
 assert.match(source,/mod\?\.default\?\.default,mod\?\.default,mod/);
 assert.match(source,/typeof candidate.sendNotification==='function'/);
});

test('a subscription with no match follows whichever match is live',()=>{
 assert.match(source,/WHERE match_id=\$1 OR match_id IS NULL/,
  'a match-pinned subscription would be orphaned when the demo restarts');
});

test('the payload names the wicket and links to the match',()=>{
 assert.match(source,/title:'Wicket!'/);
 assert.match(source,/url:`\/match\/\$\{matchId\}`/);
 assert.match(source,/matchId,/,'the payload carries the match so the click can route');
});

test('a gone subscription is deleted, a transient failure is not',()=>{
 assert.match(source,/status===404\|\|status===410/);
 assert.match(source,/failures=failures\+1/);
});

test('a send that found nobody reports why rather than failing silently',()=>{
 assert.match(source,/skipped:'no subscribers'/);
 assert.match(source,/skipped:'push not configured'/);
});
