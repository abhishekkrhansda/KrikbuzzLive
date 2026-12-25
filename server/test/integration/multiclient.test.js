import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import WebSocket from 'ws';

const enabled=Boolean(process.env.TEST_DATABASE_URL);
if(enabled)process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET||='integration-test-secret-that-is-longer-than-thirty-two-characters';
process.env.AI_API_KEY='';

const [{app},{migrate,query,pool},{ensureDemo},{setupRealtime}]=await Promise.all([
 import('../../src/app.js'),import('../../src/db.js'),import('../../src/simulator.js'),import('../../src/realtime.js')
]);

const waitFor=async(predicate,timeout=5000)=>{
 const end=Date.now()+timeout;
 while(Date.now()<end){if(predicate())return;await new Promise(r=>setTimeout(r,20))}
 throw Error('Timed out waiting for condition');
};

test('two clients in one room receive the same ordered balls', {skip:!enabled&&'Set TEST_DATABASE_URL to a disposable PostgreSQL database',timeout:30000},async t=>{
 await migrate();
 await query('TRUNCATE matches,users RESTART IDENTITY CASCADE');
 const matchId=await ensureDemo();
 const server=http.createServer(app);
 const wss=setupRealtime(server);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const port=server.address().port;
 const sockets=[];
 t.after(async()=>{
  for(const s of sockets)s.terminate();
  for(const c of wss.clients)c.terminate();
  await new Promise(r=>wss.close(r));
  await new Promise(r=>server.close(r));
  await pool.end();
 });

 const credentials={name:'Multi Fan',email:'multi@contract.test',password:'a-secure-test-password'};
 await request(app).post('/api/auth/signup').send(credentials).expect(201);
 await query("UPDATE users SET role='admin' WHERE email=$1",[credentials.email]);
 const admin=(await request(app).post('/api/auth/login').send({email:credentials.email,password:credentials.password}).expect(200)).body.token;

 const open=()=>{
  const messages=[];
  const socket=new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=0`);
  sockets.push(socket);
  socket.on('message',raw=>messages.push(JSON.parse(raw.toString())));
  return{messages};
 };
 const alpha=open(),beta=open();
 await waitFor(()=>alpha.messages.some(m=>m.type==='ready')&&beta.messages.some(m=>m.type==='ready'));

 for(let i=0;i<4;i++){
  await request(app).post(`/api/matches/${matchId}/simulate`).set('Authorization',`Bearer ${admin}`).send({action:'ball'}).expect(200);
 }
 await waitFor(()=>alpha.messages.filter(m=>m.type==='ball').length===4&&beta.messages.filter(m=>m.type==='ball').length===4);

 const seqOf=messages=>messages.filter(m=>m.type==='ball').map(m=>m.seq);
 assert.deepEqual(seqOf(alpha.messages),[1,2,3,4]);
 assert.deepEqual(seqOf(beta.messages),[1,2,3,4]);
 assert.deepEqual(seqOf(alpha.messages),seqOf(beta.messages),'both clients saw the same balls in the same order');

 for(const messages of [alpha.messages,beta.messages]){
  const seqs=seqOf(messages);
  assert.equal(new Set(seqs).size,seqs.length,'no duplicate seq');
  for(let i=1;i<seqs.length;i++)assert.ok(seqs[i]>seqs[i-1],'seq strictly increasing');
 }

 const first=alpha.messages.find(m=>m.seq===1),mirror=beta.messages.find(m=>m.seq===1);
 assert.equal(first.type,'ball');
 assert.equal(mirror.totalRuns,first.totalRuns);
 assert.equal(mirror.commentary,first.commentary);

 const gamma=open();
 await waitFor(()=>gamma.messages.filter(m=>m.type==='ball').length===4);
 assert.deepEqual(seqOf(gamma.messages),[1,2,3,4]);
 gamma.messages.length=0;
 await request(app).post(`/api/matches/${matchId}/simulate`).set('Authorization',`Bearer ${admin}`).send({action:'ball'}).expect(200);
 await waitFor(()=>gamma.messages.some(m=>m.type==='ball'&&m.seq===5));
 assert.equal(gamma.messages.find(m=>m.type==='ball').seq,5,'late joiner continues receiving live balls');
});
