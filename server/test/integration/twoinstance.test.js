/**
 * Two real API processes, one Redis, one database.
 *
 * Unlike crossinstance.test.js — which hosts two servers in one process — this
 * starts two child processes on separate ports, exactly as a scaled deployment
 * runs. The advisory lock means only one of them generates deliveries, so balls
 * are triggered through the admin endpoint and both instances' sockets must
 * still see them, which is the point of the Redis fan-out.
 *
 * Skipped unless TEST_DATABASE_URL and REDIS_URL are set.
 * Override the ports with INSTANCE_A_PORT and INSTANCE_B_PORT.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import WebSocket from 'ws';

const enabled=Boolean(process.env.TEST_DATABASE_URL&&process.env.REDIS_URL);

// Walk up from this file's own directory instead of counting URL segments:
// here=server/test/integration, so '..' twice is server/.
const HERE=dirname(fileURLToPath(import.meta.url));
const ROOT=resolve(HERE,'..','..');
const ENTRY=resolve(ROOT,'src','index.js');

const waitFor=async(predicate,timeout=20000)=>{
 const end=Date.now()+timeout;
 while(Date.now()<end){if(predicate())return;await new Promise(r=>setTimeout(r,50))}
 throw Error('Timed out waiting for condition');
};

const startInstance=port=>{
 // Fail loudly if the entry point is not where we think it is, rather than
 // spawning children that die silently in a directory with no src/.
 if(!existsSync(ENTRY))throw Error(`no server entry point at ${ENTRY} (root ${ROOT})`);
 const child=spawn(process.execPath,[ENTRY],{
  cwd:ROOT,
  env:{...process.env,DATABASE_URL:process.env.TEST_DATABASE_URL,PORT:String(port),AI_API_KEY:''},
  stdio:['ignore','pipe','pipe']
 });
 const log=[];
 child.stdout.on('data',d=>log.push(d.toString()));
 child.stderr.on('data',d=>log.push(d.toString()));
 child.on('error',e=>log.push(`spawn error: ${e.message}\n`));
 return {child,log,port};
};

const stop=async instance=>{
 if(instance.child.exitCode!==null)return;
 instance.child.kill('SIGTERM');
 await waitFor(()=>instance.child.exitCode!==null,8000).catch(()=>instance.child.kill('SIGKILL'));
};

test('two API processes share one Redis and both deliver every ball', {skip:!enabled&&'Set TEST_DATABASE_URL and REDIS_URL',timeout:90000},async t=>{
 const portA=Number(process.env.INSTANCE_A_PORT||4101);
 const portB=Number(process.env.INSTANCE_B_PORT||4102);
 const a=startInstance(portA);
 const b=startInstance(portB);
 t.after(async()=>{await stop(a);await stop(b)});

 const up=async port=>{
  try{const r=await fetch(`http://127.0.0.1:${port}/api/health`);return r.ok}catch{return false}
 };
 await waitFor(()=>up(portA)&&up(portB),40000).catch(()=>{
  throw Error(`instances did not start:\nA:\n${a.log.join('')}\nB:\n${b.log.join('')}`);
 });

 // Let captured output settle before reading it, so a slow flush cannot make a
 // healthy startup look like silence.
 await new Promise(r=>setTimeout(r,1500));
 const both=a.log.join('')+b.log.join('');

 assert.match(both,/Event bus connected; instance/,'at least one instance must connect the bus');
 assert.equal((both.match(/Simulator worker acquired database lock/g)||[]).length,1,
  'exactly one instance may generate deliveries');

 const matches=await (await fetch(`http://127.0.0.1:${portA}/api/matches`)).json();
 const matchId=matches.matches.find(m=>m.status==='live')?.id;
 assert.ok(matchId,'a live demo match must exist');

 const email=`twoinstance-${Date.now()}@contract.test`;
 const password='a-secure-test-password';
 const signup=await fetch(`http://127.0.0.1:${portA}/api/auth/signup`,{
  method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({name:'Two Instance',email,password})
 });
 const token=(await signup.json()).token;
 assert.ok(token,'signup must return a token');

 const open=socketHost=>{
  const received=new Map();
  const socket=new WebSocket(`ws://127.0.0.1:${socketHost}/ws?matchId=${matchId}&since=0`);
  socket.on('message',raw=>{
   const m=JSON.parse(raw.toString());
   if(m.type==='ball')received.set(m.seq,Date.parse(m.data?.timestamp||m.timestamp||''));
  });
  socket.on('error',e=>console.error('socket error',e.message));
  return {socket,received};
 };
 const clientA=open(portA),clientB=open(portB);
 t.after(()=>{clientA.socket.terminate();clientB.socket.terminate()});
 await waitFor(()=>clientA.socket.readyState===1&&clientB.socket.readyState===1);

 await fetch(`http://127.0.0.1:${portA}/api/matches/${matchId}/simulate`,{
  method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
  body:JSON.stringify({action:'ball'})
 });

 // Both instances must deliver it, though only one generated it.
 await waitFor(()=>clientA.received.size>=1&&clientB.received.size>=1,25000).catch(()=>{
  throw Error(`a ball did not reach both instances: A=${clientA.received.size} B=${clientB.received.size}\n`+
   `A:\n${a.log.join('')}\nB:\n${b.log.join('')}`);
 });

 const seqsA=[...clientA.received.keys()].sort((x,y)=>x-y);
 const seqsB=[...clientB.received.keys()].sort((x,y)=>x-y);
 assert.deepEqual(seqsA,seqsB,'both processes saw the same balls in the same order');
 assert.equal(new Set(seqsA).size,seqsA.length,'no duplicate delivery');
 console.log(`TWO-INSTANCE RESULT match=${matchId} seqs=${seqsA.join(',')} A=${seqsA.length} B=${seqsB.length}`);
});
