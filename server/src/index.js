import 'dotenv/config';
import http from 'node:http';
import {app} from './app.js';
import {migrate} from './migrate.js';
import {setupRealtime,deliverLocal} from './realtime.js';
import {startSimulator} from './simulator.js';
import {startEventBus,stopEventBus} from './events.js';

if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)throw Error('JWT_SECRET must contain at least 32 characters');

await migrate();
const server=http.createServer(app);
setupRealtime(server);

// Cross-instance delivery: events published by another API instance are
// handed to this instance's sockets. A no-op when REDIS_URL is unset.
await startEventBus(({matchId,type,data})=>deliverLocal(matchId,type,data));

const port=process.env.PORT||4000;
server.listen(port,()=>console.log(`Krikbuzz API listening on ${port}`));

// A second instance will not acquire the advisory lock, so only one worker
// generates deliveries even when several instances share the database.
await startSimulator();

const stop=async()=>{
 await stopEventBus();
 server.close(async()=>{
  const {pool}=await import('./db.js');
  await pool.end().catch(()=>{});
  process.exit(0);
 });
};
process.on('SIGTERM',stop);
process.on('SIGINT',stop);
