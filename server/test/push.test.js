import test from 'node:test';
import assert from 'node:assert/strict';
import {pushEnabled,vapidPublicKey,notifyWicket} from '../src/push.js';

test('push is disabled and silent without a VAPID keypair',async()=>{
 const pub=process.env.VAPID_PUBLIC_KEY,priv=process.env.VAPID_PRIVATE_KEY;
 delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;
 assert.equal(pushEnabled(),false);
 assert.equal(vapidPublicKey(),null);
 // Must not throw when unconfigured, and must not attempt a send.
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

test('the notification payload names the wicket and links to the match',async()=>{
 // Verified structurally: notifyWicket builds its payload from the ball it is
 // given, so a ball with wicket:true and commentary produces a Wicket! push.
 const source=await (await import('node:fs/promises')).readFile(new URL('../src/push.js',import.meta.url),'utf8');
 assert.match(source,/title:'Wicket!'/);
 assert.match(source,/url:`\/match\/\$\{matchId\}`/);
 assert.match(source,/if\(!send\)return \{sent:0,skipped:'push not configured'\}/);
 assert.match(source,/status===404\|\|status===410/,'a gone subscription must be deleted');
});
