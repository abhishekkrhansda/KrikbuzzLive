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
 while(Date.now()<end){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,25))}
 throw Error('Timed out waiting for WebSocket message');
};

test('complete HTTP, authorization and WebSocket contract', {skip:!enabled&&'Set TEST_DATABASE_URL to a disposable PostgreSQL database',timeout:30000},async t=>{
 await migrate();
 await query('TRUNCATE matches,users RESTART IDENTITY CASCADE');
 const matchId=await ensureDemo();
 const server=http.createServer(app);
 const wss=setupRealtime(server);
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port;
 const sockets=[];
 t.after(async()=>{
  for(const socket of sockets)socket.terminate();
  for(const client of wss.clients)client.terminate();
  await new Promise(resolve=>wss.close(resolve));
  await new Promise(resolve=>server.close(resolve));
  await pool.end();
 });

 const health=await request(app).get('/api/health').expect(200);
 assert.deepEqual(health.body,{status:'ok'});

 const credentials={name:'Contract Fan',email:'fan@contract.test',password:'a-secure-test-password'};
 const signup=await request(app).post('/api/auth/signup').send(credentials).expect(201);
 assert.equal(typeof signup.body.token,'string');
 assert.equal(signup.body.user.email,credentials.email);
 const fanToken=signup.body.token;
 const login=await request(app).post('/api/auth/login').send({email:credentials.email,password:credentials.password}).expect(200);
 assert.equal(typeof login.body.token,'string');
 assert.equal(login.body.user.role,'fan');

 const matches=await request(app).get('/api/matches').expect(200);
 assert.ok(matches.body.matches.some(match=>match.id===matchId));

 await request(app).post(`/api/matches/${matchId}/predictions`).send({innings:1,over:1,bucket:'0-5'}).expect(401);
 const prediction=await request(app).post(`/api/matches/${matchId}/predictions`).set('Authorization',`Bearer ${fanToken}`).send({innings:1,over:1,bucket:'0-5'}).expect(201);
 assert.equal(prediction.body.prediction.over_number,1);
 assert.equal(prediction.body.prediction.bucket,0);
 await request(app).post(`/api/matches/${matchId}/predictions`).set('Authorization',`Bearer ${fanToken}`).send({innings:1,over:1,bucket:0}).expect(409);

 const leaderboard=await request(app).get(`/api/matches/${matchId}/leaderboard`).expect(200);
 assert.equal(leaderboard.body.leaderboard[0].name,credentials.name);
 const chat=await request(app).post(`/api/matches/${matchId}/chat`).set('Authorization',`Bearer ${fanToken}`).send({text:'Hello from the contract test'}).expect(201);
 assert.equal(chat.body.message.body,'Hello from the contract test');
 assert.equal(chat.body.message.text,'Hello from the contract test');
 const history=await request(app).get(`/api/matches/${matchId}/chat`).expect(200);
 assert.equal(history.body.messages.length,1);

 const answer=await request(app).post(`/api/matches/${matchId}/ask`).set('Authorization',`Bearer ${fanToken}`).send({question:'Who is the top scorer?'}).expect(200);
 assert.equal(typeof answer.body.answer,'string');
 await request(app).post(`/api/matches/${matchId}/simulate`).set('Authorization',`Bearer ${fanToken}`).send({action:'ball'}).expect(403);

 await query("UPDATE users SET role='admin' WHERE email=$1",[credentials.email]);
 const adminLogin=await request(app).post('/api/auth/login').send({email:credentials.email,password:credentials.password}).expect(200);
 const adminToken=adminLogin.body.token;
 await request(app).post(`/api/matches/${matchId}/simulate`).set('Authorization',`Bearer ${adminToken}`).send({action:'ball'}).expect(200);
 const firstBalls=await request(app).get(`/api/matches/${matchId}/balls?since=0`).expect(200);
 assert.equal(firstBalls.body.balls.length,1);
 assert.equal(firstBalls.body.balls[0].seq,1);

 const openSocket=since=>{
  const messages=[];
  const socket=new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${matchId}&since=${since}`);
  sockets.push(socket);
  socket.on('message',raw=>messages.push(JSON.parse(raw.toString())));
  return{socket,messages};
 };
 const live=openSocket(0);
 await waitFor(()=>live.messages.some(message=>message.type==='ready'));
 const replay=live.messages.find(message=>message.type==='ball');
 assert.equal(replay.seq,1);
 assert.equal(replay.data.seq,1);
 assert.ok(Number.isInteger(replay.seq));

 await request(app).post(`/api/matches/${matchId}/simulate`).set('Authorization',`Bearer ${adminToken}`).send({action:'ball'}).expect(200);
 await waitFor(()=>live.messages.some(message=>message.type==='ball'&&message.seq===2));
 const delivered=live.messages.find(message=>message.type==='ball'&&message.seq===2);
 assert.equal(delivered.type,'ball');
 assert.equal(delivered.data.seq,2);

 const sinceOne=await request(app).get(`/api/matches/${matchId}/balls?since=1`).expect(200);
 assert.deepEqual(sinceOne.body.balls.map(ball=>ball.seq),[2]);
 live.socket.close();
 await waitFor(()=>live.socket.readyState===WebSocket.CLOSED);
 const reconnected=openSocket(1);
 await waitFor(()=>reconnected.messages.some(message=>message.type==='ready'));
 const replayed=reconnected.messages.filter(message=>message.type==='ball');
 assert.deepEqual(replayed.map(message=>message.seq),[2]);
 assert.equal(new Set(replayed.map(message=>message.seq)).size,replayed.length);
});
