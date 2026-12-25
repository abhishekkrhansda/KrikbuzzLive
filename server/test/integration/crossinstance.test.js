/**
 * Cross-instance delivery.
 *
 * Two independent http servers are started from the single realtime module,
 * each with its own room map keyed by server. That mirrors two API instances
 * sharing one Redis: a socket on instance B must receive an event generated
 * on instance A.
 *
 * A raw Redis probe subscribes to the same channel as a third listener, so a
 * failure says which stage dropped the event.
 *
 * Skipped unless TEST_DATABASE_URL and REDIS_URL are both set.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';

// One process hosts both servers here, so an event published by this bus must
// still be delivered back onto it — otherwise the bus would suppress exactly the
// event under test. In production each process owns one server and the
// suppression is correct, so this is set only for this test.
process.env.KRIKBUZZ_DELIVER_OWN_EVENTS='1';

const enabled=Boolean(process.env.TEST_DATABASE_URL&&process.env.REDIS_URL);
if(enabled)process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET||='integration-test-secret-that-is-longer-than-thirty-two-characters';
process.env.AI_API_KEY='';

const [{app},{migrate,query,pool},{ensureDemo},{setupRealtime,broadcast,deliverLocal},{startEventBus,stopEventBus,busEnabled}]=await Promise.all([
 import('../../src/app.js'),import('../../src/db.js'),import('../../src/simulator.js'),
 import('../../src/realtime.js'),import('../../src/events.js')
]);

const waitFor=async(predicate,timeout=6000)=>{
 const end=Date.now()+timeout;
 while(Date.now()<end){if(predicate())return;await new Promise(r=>setTimeout(r,25))}
 throw Error('Timed out waiting for condition');
};

test('a ball generated on instance A reaches a socket on instance B', {skip:!enabled&&'Set TEST_DATABASE_URL and REDIS_URL',timeout:40000},async t=>{
 await migrate();
 await query('TRUNCATE matches,users RESTART IDENTITY CASCADE');
 const matchId=await ensureDemo();

 // One module, two servers. Rooms are keyed by server, so the two instances
 // stay isolated without a second copy of the module.
 const serverA=http.createServer(app),serverB=http.createServer(app);
 const wssA=setupRealtime(serverA),wssB=setupRealtime(serverB);
 await new Promise(r=>serverA.listen(0,'127.0.0.1',r));
 await new Promise(r=>serverB.listen(0,'127.0.0.1',r));
 const portA=serverA.address().port,portB=serverB.address().port;

 // Deliver an arriving event to EVERY server's rooms here, because this test
 // hosts both "instances" in one process and the bus cannot tell them apart.
 // In production onMessage is wired to the single server's deliverLocal, so
 // passing both is a no-op for the one that has no such socket.
 const busOn=await startEventBus(({matchId:m,type,data})=>{
  deliverLocal(m,type,data,serverA);
  deliverLocal(m,type,data,serverB);
 });
 assert.equal(busOn,true,'the event bus must connect');
 assert.equal(busEnabled(),true,'the bus must report enabled');

 const sockets=[];
 // Raw Redis listener: a third subscriber that proves the envelope left the
 // publisher, independently of either instance's socket handling.
 const {createClient}=await import('redis');
 const probe=createClient({url:process.env.REDIS_URL});
 const probeSeen=[];
 probe.on('error',e=>console.error('Probe redis error',e.message));
 await probe.connect();
 await probe.subscribe('krikbuzz:events',raw=>{try{probeSeen.push(JSON.parse(raw))}catch{}});

 t.after(async()=>{
  for(const s of sockets)s.terminate();
  await probe.quit().catch(()=>{});
  await stopEventBus();
  await new Promise(r=>wssA.close(r));
  await new Promise(r=>wssB.close(r));
  await new Promise(r=>serverA.close(r));
  await new Promise(r=>serverB.close(r));
  await pool.end();
 });

 const openOn=port=>{
  const messages=[];
  const socket=new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=0`);
  sockets.push(socket);
  socket.on('message',raw=>messages.push(JSON.parse(raw.toString())));
  socket.on('error',e=>console.error('Socket error on port',port,e.message));
  return{messages};
 };

 const clientA=openOn(portA),clientB=openOn(portB);
 await waitFor(()=>clientA.messages.some(m=>m.type==='ready')&&clientB.messages.some(m=>m.type==='ready'));

 // Publish a ball on instance A only. A's own socket gets it directly; B must
 // receive it purely via Redis.
 const published={matchId,seq:999,innings:1,overNumber:1,ballNumber:1,totalRuns:4,
  batsmanRuns:4,extras:0,extraType:null,wicket:false,wicketType:null,dismissedPlayer:null,
  legalDelivery:true,batsman:'Aarav Sharma',bowler:'Finn Morgan',
  commentary:'Cross-instance probe: FOUR!',timestamp:new Date().toISOString()};
 broadcast(matchId,'ball',published,serverA);

 await waitFor(()=>clientA.messages.some(m=>m.type==='ball'&&m.seq===999));

 const diag={
  probeEnvelopes:probeSeen.filter(e=>e.type==='ball').length,
  bBalls:clientB.messages.filter(m=>m.type==='ball').length,
  bTypes:clientB.messages.map(m=>m.type)
 };
 try{
  await waitFor(()=>clientB.messages.some(m=>m.type==='ball'&&m.seq===999));
 }catch{
  throw new Error(`Instance B did not receive the ball. Diagnostics: ${JSON.stringify(diag)}. `+
   `probeEnvelopes>0 means the publish reached Redis and delivery is at fault; `+
   `0 means the publish never left.`);
 }

 const onA=clientA.messages.find(m=>m.type==='ball'&&m.seq===999);
 const onB=clientB.messages.find(m=>m.type==='ball'&&m.seq===999);
 assert.equal(onB.type,'ball');
 assert.equal(onB.seq,999,'instance B received the ball published on A');
 assert.equal(onB.totalRuns,onA.totalRuns);
 assert.equal(onB.commentary,onA.commentary);
 assert.equal(onB.data.seq,999);

 // Each socket must see the ball exactly once.
 for(const messages of [clientA.messages,clientB.messages]){
  const seqs=messages.filter(m=>m.type==='ball').map(m=>m.seq);
  assert.equal(new Set(seqs).size,seqs.length,'no duplicate delivery');
 }

 // A publish on B must reach A, so the fan-out is symmetric.
 broadcast(matchId,'ball',{...published,seq:1000,commentary:'Return probe: SIX!'},serverB);
 await waitFor(()=>clientA.messages.some(m=>m.type==='ball'&&m.seq===1000));
 assert.equal(clientA.messages.find(m=>m.type==='ball'&&m.seq===1000).seq,1000);
});
