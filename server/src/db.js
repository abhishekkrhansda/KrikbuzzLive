import pg from 'pg';
const {Pool}=pg;
export const pool=new Pool({connectionString:process.env.DATABASE_URL,max:10});
export const query=(text,params)=>pool.query(text,params);
export async function transaction(fn){const c=await pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}
// Migrations are owned by migrate.js; re-exported here so older imports keep working.
export {migrate} from './migrate.js';
