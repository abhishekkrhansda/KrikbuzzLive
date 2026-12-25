import 'dotenv/config';import http from 'node:http';import {app} from './app.js';import {migrate} from './db.js';import {setupRealtime} from './realtime.js';import {startSimulator} from './simulator.js';
if(!process.env.JWT_SECRET||process.env.JWT_SECRET.length<32)throw Error('JWT_SECRET must contain at least 32 characters');
await migrate();const server=http.createServer(app);setupRealtime(server);const port=process.env.PORT||4000;server.listen(port,()=>console.log(`Krikbuzz API listening on ${port}`));await startSimulator();
const stop=()=>server.close(()=>process.exit(0));process.on('SIGTERM',stop);process.on('SIGINT',stop);
