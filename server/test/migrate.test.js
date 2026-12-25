import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {listMigrations} from '../src/migrate.js';

test('migration files are numbered and listed in order',async()=>{
 const files=await listMigrations();
 assert.ok(files.length>=2,'expected at least the init and the ALTER migration');
 const names=files.map(f=>f.name);
 assert.deepEqual(names,[...names].sort(),'files sort deterministically');
 assert.ok(names.every(n=>/^\d{3}_[a-z0-9_]+\.sql$/.test(n)),'each file is NNN_name.sql');
 assert.ok(names.includes('001_init.sql'));
 const numbers=names.map(n=>Number(n.slice(0,3)));
 assert.equal(new Set(numbers).size,numbers.length,'no duplicate migration numbers');
 for(let i=1;i<numbers.length;i++)assert.ok(numbers[i]>numbers[i-1],'numbers strictly increase');
});

test('the ALTER migration is idempotent for existing installs',async()=>{
 const sql=await readFile(new URL('../migrations/002_add_match_players.sql',import.meta.url),'utf8');
 assert.match(sql,/CREATE TABLE IF NOT EXISTS match_players/);
 assert.match(sql,/ALTER TABLE matches ADD COLUMN IF NOT EXISTS/);
 assert.ok(!/\bDROP\s+(TABLE|COLUMN)\b/i.test(sql),'a migration must not drop data it cannot restore');
});

test('the runner is what the server entry point uses',async()=>{
 const index=await readFile(new URL('../src/index.js',import.meta.url),'utf8');
 assert.match(index,/from '\.\/migrate\.js'/,'index.js must use the migration runner');
});

test('a failed migration rolls back and records nothing',async()=>{
 const src=await readFile(new URL('../src/migrate.js',import.meta.url),'utf8');
 const begin=src.indexOf("await client.query('BEGIN')");
 const insert=src.indexOf('INSERT INTO schema_migrations');
 const commit=src.indexOf("await client.query('COMMIT')");
 const rollback=src.indexOf("await client.query('ROLLBACK')");
 assert.ok(begin>-1&&insert>-1&&commit>-1&&rollback>-1);
 assert.ok(begin<insert&&insert<commit,'the name is recorded only inside the transaction');
 assert.ok(rollback>commit,'rollback is the failure path, after the commit attempt');
 assert.match(src,/throw new Error\(`Migration \$\{name\} failed/,'a failed migration must surface, not be swallowed');
});
