import {WebSocketServer} from 'ws';
import {query} from './db.js';
import {ballMessage} from './contracts.js';
import {publishEvent,busEnabled} from './events.js';

const rooms=new Map();
let wss;

function sendBall(ws,matchId,data){
 if(data.seq<=ws.lastSent)return false;
 ws.lastSent=data.seq;
 ws.send(JSON.stringify(ballMessage(matchId,data)));
 return true;
}

/** Deliver to sockets on THIS instance only. */
export function deliverLocal(matchId,type,data){
 const payload=type==='ball'?JSON.stringify(ballMessage(matchId,data)):JSON.stringify({type,data,matchId});
 for(const ws of rooms.get(matchId)||[]){
  if(ws.readyState!==1)continue;
  if(ws.replaying&&type==='ball')ws.buffer.push(data);
  else if(type==='ball')sendBall(ws,matchId,data);
  else ws.send(payload);
 }
}

/**
 * Broadcast to every instance. Local delivery is immediate; Redis carries the
 * same event to other instances, whose subscribers then call deliverLocal.
 * Our own envelope is skipped by the receiver, so a local socket is never sent
 * the same ball twice.
 */
export function broadcast(matchId,type,data){
 deliverLocal(matchId,type,data);
 if(busEnabled())void publishEvent(matchId,type,data).catch(e=>console.error('Event publish failed',e));
}

export function setupRealtime(server){
 wss=new WebSocketServer({server,path:'/ws'});
 wss.on('connection',async(ws,req)=>{
  const url=new URL(req.url,'http://localhost');
  const matchId=url.searchParams.get('matchId');
  const since=Number(url.searchParams.get('since')||0);
  if(!matchId||!Number.isSafeInteger(since)||since<0){ws.close(1008,'Valid matchId and since required');return}
  if(!rooms.has(matchId))rooms.set(matchId,new Set());
  rooms.get(matchId).add(ws);
  Object.assign(ws,{buffer:[],replaying:true,lastSent:since});
  try{
   const {rows}=await query('SELECT seq,data FROM balls WHERE match_id=$1 AND seq>$2 ORDER BY seq',[matchId,since]);
   for(const row of rows)sendBall(ws,matchId,{...row.data,seq:row.seq});
   ws.replaying=false;
   ws.buffer.sort((a,b)=>a.seq-b.seq).forEach(data=>sendBall(ws,matchId,data));
   ws.buffer=[];
   ws.send(JSON.stringify({type:'ready',data:{matchId,lastSeq:ws.lastSent},matchId}));
  }catch(error){console.error('WebSocket replay failed',error);ws.close(1011,'Replay failed')}
  ws.on('message',raw=>{try{if(JSON.parse(raw).type==='ping')ws.send(JSON.stringify({type:'pong',data:{},matchId}))}catch{}});
  ws.on('close',()=>rooms.get(matchId)?.delete(ws));
 });
 const heartbeat=setInterval(()=>{for(const ws of wss.clients)if(ws.readyState===1)ws.ping()},30000);
 wss.on('close',()=>clearInterval(heartbeat));
 return wss;
}

export const activeConnections=()=>wss?.clients.size||0;
export const activeRooms=()=>rooms.size;
