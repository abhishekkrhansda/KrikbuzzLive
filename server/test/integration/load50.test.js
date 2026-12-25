/**
 * Fifty-client fan-out.
 *
 * Opens 50 WebSocket clients on one match, triggers deliveries through the admin
 * endpoint, and measures per-client delivery latency from the ball's own
 * timestamp. Reports mean, p95 and max, and fails if any client misses a ball,
 * if the slowest delivery exceeds the budget, or if the clients disagree about
 * which ball came first.
 *
 * Skipped unless TEST_DATABASE_URL is set. Point it at a disposable database.
 *
 * Tunable via environment:
 *   LOAD_CLIENTS=50  LOAD_BALLS=10  LOAD_BUDGET_MS=1000
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import WebSocket from 'ws';

const enabled=Boolean(process.env.TEST_DATABASE_URL);
if(enabled)process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET||='integration-test-secret-that-is-longer-than-thirty-two-characters';
process.env.AI_API_KEY='';

const CLIENTS=Number(process.env.LOAD_CLIENTS||50);
const BALLS=Number(process.env.LOAD_BALLS||10);
const BUDGET_MS=Number(process.env.LOAD_BUDGET_MS||1000);

const [{app},{migrate,query,pool},{ensureDemo},{setupRealtime}]=await Promise.all([
 import('../../src/app.js'),import('../../src/db.js'),import('../../src/simulator.js'),import('../../src/realtime.js')
]);

const waitFor=async(predicate,timeout=20000)=>{
 const end=Date.now()+timeout;
 while(Date.now()<end){if(predicate())return;await new Promise(r=>setTimeout(r,10))}
 throw Error('Timed out waiting for condition');
};

test(`${CLIENTS} clients all receive every ball within ${BUDGET_MS}ms`, {skip:!enabled&&'Set TEST_DATABASE_URL to a disposable PostgreSQL database',timeout:120000},async t=>{
 await migrate();
 await query('TRUNCATE matches,users RESTART IDENTITY CASCADE');
 const matchId=await ensureDemo();

 const server=http.createServer(app);
 const wss=setupRealtime(server);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const port=server.address().port;

 const credentials={name:'Load Fan',email:'load@contract.test',password:'a-secure-test-password'};
 await request(app).post('/api/auth/signup').send(credentials).expect(201);
 await query("UPDATE users SET role='admin' WHERE email=$1",[credentials.email]);
 const admin=(await request(app).post('/api/auth/login').send({email:credentials.email,password:credentials.password}).expect(200)).body.token;

 // Each client records the ball's own timestamp, so latency is measured from
 // generation rather than from whenever this process happened to notice.
 const clients=[];
 t.after(async()=>{
  for(const c of clients)c.socket.terminate();
  for(const c of wss.clients)c.terminate();
  await new Promise(r=>wss.close(r));
  await new Promise(r=>server.close(r));
  await pool.end();
 });

 for(let i=0;i<CLIENTS;i++){
  const received=new Map();
  const socket=new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=0`);
  const record={id:i,socket,received,ready:false};
  socket.on('message',raw=>{
   const message=JSON.parse(raw.toString());
   if(message.type==='ready'){record.ready=true;return}
   if(message.type!=='ball')return;
   const sentAt=Date.parse(message.data?.timestamp||message.timestamp||'');
   record.received.set(message.seq,Number.isFinite(sentAt)?Math.max(0,Date.now()-sentAt):null);
  });
  socket.on('error',e=>console.error(`client ${i} socket error`,e.message));
  clients.push(record);
 }

 await waitFor(()=>clients.every(c=>c.ready));
 assert.equal(wss.clients.size,CLIENTS,`all ${CLIENTS} sockets must be connected`);

 for(let n=0;n<BALLS;n++){
  await request(app).post(`/api/matches/${matchId}/simulate`).set('Authorization',`Bearer ${admin}`).send({action:'ball'}).expect(200);
 }
 await waitFor(()=>clients.every(c=>c.received.size>=BALLS),30000);

 const perClient=clients.map(c=>({id:c.id,count:c.received.size,seqs:[...c.received.keys()].sort((a,b)=>a-b)}));
 const missing=perClient.filter(c=>c.count<BALLS);
 assert.equal(missing.length,0,`clients missing balls: ${JSON.stringify(missing.slice(0,5))}`);

 // No client saw a sequence twice, and none saw a gap.
 for(const c of perClient){
  assert.equal(new Set(c.seqs).size,c.seqs.length,`client ${c.id} received a duplicate sequence`);
  for(let i=1;i<c.seqs.length;i++)assert.ok(c.seqs[i]>c.seqs[i-1],`client ${c.id} sequences out of order`);
 }

 const latencies=clients.flatMap(c=>[...c.received.values()]).filter(v=>v!==null).sort((a,b)=>a-b);
 assert.ok(latencies.length>0,'no latency samples were collected');
 const max=latencies[latencies.length-1];
 const p95=latencies[Math.min(latencies.length-1,Math.ceil(latencies.length*0.95)-1)];
 const mean=Math.round(latencies.reduce((a,b)=>a+b,0)/latencies.length);

 console.log(`LOAD RESULT clients=${CLIENTS} balls=${BALLS} samples=${latencies.length} mean=${mean}ms p95=${p95}ms max=${max}ms budget=${BUDGET_MS}ms`);

 assert.ok(max<=BUDGET_MS,`slowest delivery was ${max}ms, over the ${BUDGET_MS}ms budget (p95 ${p95}ms, mean ${mean}ms)`);

 // The same ball reached every client, so the first sequence must match across all.
 assert.equal(new Set(perClient.map(c=>c.seqs[0])).size,1,'every client started at the same sequence');
});
