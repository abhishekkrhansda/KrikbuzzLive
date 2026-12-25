/**
 * Migration runner.
 *
 * Numbered .sql files in server/migrations are applied in order and recorded in
 * a schema_migrations table, so a later schema change is a new file rather than
 * an edit to 001_init.sql. Already-applied files are skipped, which makes
 * startup idempotent and safe to run on every boot.
 *
 * Each file runs inside a transaction: if any statement fails, that migration
 * is rolled back completely and nothing is recorded, so the next run retries it
 * rather than starting from a half-applied schema.
 */
import {readdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

// Loaded lazily so that listing and reading migrations needs no database driver.
let db=null;
async function database(){
 if(!db)db=await import('./db.js');
 return db;
}

const DIR=fileURLToPath(new URL('../migrations/',import.meta.url));

export async function listMigrations(){
 const files=(await readdir(DIR)).filter(f=>f.endsWith('.sql')).sort();
 return files.map(name=>({name,sqlPath:new URL(`../migrations/${name}`,import.meta.url)}));
}

async function ensureRegistry(){
 const {query}=await database();
 await query(`CREATE TABLE IF NOT EXISTS schema_migrations(
  name TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  duration_ms INT
 )`);
}

export async function appliedMigrations(){
 await ensureRegistry();
 const {query}=await database();
 const {rows}=await query('SELECT name FROM schema_migrations ORDER BY name');
 return new Set(rows.map(r=>r.name));
}

export async function migrate({log=console.log}={}){
 await ensureRegistry();
 const done=await appliedMigrations();
 const files=await listMigrations();
 const ran=[];
 for(const {name,sqlPath} of files){
  if(done.has(name))continue;
  const sql=await readFile(sqlPath,'utf8');
  const started=Date.now();
  const {pool}=await database();
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   await client.query(sql);
   const ms=Date.now()-started;
   await client.query('INSERT INTO schema_migrations(name,duration_ms) VALUES($1,$2)',[name,ms]);
   await client.query('COMMIT');
   ran.push({name,durationMs:ms});
   log(`Migration applied: ${name} (${ms}ms)`);
  }catch(error){
   await client.query('ROLLBACK').catch(()=>{});
   throw new Error(`Migration ${name} failed: ${error.message}`);
  }finally{
   client.release();
  }
 }
 if(!ran.length)log('Database schema up to date');
 return ran;
}
