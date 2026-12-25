import pg from 'pg';
const {Pool}=pg;
export const pool=new Pool({connectionString:process.env.DATABASE_URL,max:10});
export const query=(text,params)=>pool.query(text,params);
export async function transaction(fn){const c=await pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}
export async function migrate(){await query('CREATE EXTENSION IF NOT EXISTS pgcrypto');await query('CREATE EXTENSION IF NOT EXISTS citext');const {readFile}=await import('node:fs/promises');await query(await readFile(new URL('../migrations/001_init.sql',import.meta.url),'utf8'))}
