/**
 * Cross-instance delivery.
 *
 * Two independent http servers are started in one process, each with its own
 * WebSocketServer via setupRealtime(). That mirrors two API instances sharing
 * one Redis: a socket on instance B must receive an event generated on A.
 *
 * A raw Redis probe subscribes to the same channel as a third listener, so a
 * failure says which stage dropped the event: publish, or the receiving
 * instance's deliverLocal.
 *
 * Skipped unless TEST_DATABASE_URL and REDIS_URL are both set.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';

const enabled=Boolean(process.env.TEST_DATABASE_URL&&process.env.REDIS_URL);
if(enabled)process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET||='integration-test-secret-that-is-longer-than-thirty-two-characters';
process.env.AI_API_KEY='';

const [{app},{migrate,query,pool},{ensureDemo}]=await Promise.all([
 import('../../src/app.js'),import('../../src/db.js'),import('../../src/simulator.js')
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

 // Each instance needs its own copy of the realtime module so that rooms and
 // sockets are genuinely separate, exactly as separate processes would be.
 const instanceA=await import('../../src/realtime.js?instance=a');
 const instanceB=await import('../../src/realtime.js?instance=b');
 const busA=await import('../../src/events.js?instance=a');
 const busB=await import('../../src/events.js?instance=b');

 const serverA=http.createServer(app),serverB=http.createServer(app);
 const wssA=instanceA.setupRealtime(serverA),wssB=instanceB.setupRealtime(serverB);
 await new Promise(r=>serverA.listen(0,'127.0.0.1',r));
 await new Promise(r=>serverB.listen(0,'127.0.0.1',r));
 const portA=serverA.address().port,portB=serverB.address().port;

 // Both instances subscribe to the shared Redis channel and feed their own sockets.
 const busAOn=await busA.startEventBus(({matchId:m,type,data})=>instanceA.deliverLocal(m,type,data));
 const busBOn=await busB.startEventBus(({matchId:m,type,data})=>instanceB.deliverLocal(m,type,data));
 assert.equal(busAOn,true,'instance A must connect its bus');
 assert.equal(busBOn,true,'instance B must connect its bus');
 assert.equal(busA.busEnabled(),true,'instance A must have a live bus');
 assert.equal(busB.busEnabled(),true,'instance B must have a live bus');
 assert.notEqual(busA.busInstanceId(),busB.busInstanceId(),'the two instances must be distinct');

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
  await busA.stopEventBus();
  await busB.stopEventBus();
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

 // Publish a ball on instance A only. Instance A's own socket gets it directly;
 // instance B must receive it purely via Redis.
 const published={matchId,seq:999,innings:1,overNumber:1,ballNumber:1,totalRuns:4,
  batsmanRuns:4,extras:0,extraType:null,wicket:false,wicketType:null,dismissedPlayer:null,
  legalDelivery:true,batsman:'Aarav Sharma',bowler:'Finn Morgan',
  commentary:'Cross-instance probe: FOUR!',timestamp:new Date().toISOString()};
 instanceA.broadcast(matchId,'ball',published);

 await waitFor(()=>clientA.messages.some(m=>m.type==='ball'&&m.seq===999));

 // Record the diagnostic state before asserting, so a failure names its stage.
 const diag={
  probeEnvelopes:probeSeen.filter(e=>e.type==='ball').length,
  bBallMessages:clientB.messages.filter(m=>m.type==='ball').length,
  bMessageTypes:clientB.messages.map(m=>m.type),
  roomsA:instanceA.activeRooms(),roomsB:instanceB.activeRooms(),
  connsA:instanceA.activeConnections(),connsB:instanceB.activeConnections()
 };
 try{
  await waitFor(()=>clientB.messages.some(m=>m.type==='ball'&&m.seq===999));
 }catch(error){
  throw new Error(`Instance B did not receive the ball. Diagnostics: ${JSON.stringify(diag)}. `+
   `probeEnvelopes>0 means publish worked and B's deliverLocal is at fault; `+
   `probeEnvelopes=0 means the publish never left instance A.`);
 }

 const onA=clientA.messages.find(m=>m.type==='ball'&&m.seq===999);
 const onB=clientB.messages.find(m=>m.type==='ball'&&m.seq===999);
 assert.equal(onB.type,'ball');
 assert.equal(onB.seq,999,'instance B received the ball published on A');
 assert.equal(onB.totalRuns,onA.totalRuns);
 assert.equal(onB.commentary,onA.commentary);
 assert.equal(onB.data.seq,999);

 for(const messages of [clientA.messages,clientB.messages]){
  const seqs=messages.filter(m=>m.type==='ball').map(m=>m.seq);
  assert.equal(new Set(seqs).size,seqs.length,'no duplicate delivery');
 }

 // A publish on B must reach A, so the fan-out is symmetric.
 const back={...published,seq:1000,commentary:'Return probe: SIX!'};
 instanceB.broadcast(matchId,'ball',back);
 await waitFor(()=>clientA.messages.some(m=>m.type==='ball'&&m.seq===1000));
 assert.equal(clientA.messages.find(m=>m.type==='ball'&&m.seq===1000).seq,1000);
});
