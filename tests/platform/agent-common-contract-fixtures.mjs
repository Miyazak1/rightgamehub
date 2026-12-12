// Synthetic databases only; a deliberately different variable from application URLs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';
import {createRequire} from 'node:module';import {randomBytes,createHash} from 'node:crypto';
import {loadCommonSchemaBundle,parseCommonSql} from '../../apps/api/src/agent-common-schema.mjs';
export const root=path.resolve(import.meta.dirname,'../..');
const url=new URL(process.env.QA_LEDGER_TEST_URL??'postgresql://invalid/invalid');
assert.equal(process.env.QA_LEDGER_TEST_ISOLATED,'1');assert.equal(url.hostname,'127.0.0.1');assert.equal(url.username,'qa_ledger_test');assert.match(url.pathname,/^\/qa_ledger_test_[a-f0-9]{32}$/);
assert.equal(process.env.COMMON_LEGACY_FIXTURE_CATALOG,'/legacy-fixture');
const {Pool}=createRequire('/app/apps/api/package.json')('pg');
export const admin=new Pool({connectionString:url.href,max:1}),bundle=await loadCommonSchemaBundle(root);
export async function fixture(action){
 const name='qa_common_'+randomBytes(16).toString('hex');await admin.query('CREATE DATABASE "'+name+'"');const u=new URL(url);u.pathname='/'+name;const pool=new Pool({connectionString:u.href,max:4});
 try{return await action(pool);}finally{await pool.end();assert.match(name,/^qa_common_[a-f0-9]{32}$/);await admin.query('DROP DATABASE "'+name+'"');await admin.query('CHECKPOINT');}
}
export async function legacy(pool,n){
 const files=(await fs.readdir('/legacy-fixture')).filter(f=>/^\d{4}_.*\.sql$/.test(f)).sort().slice(0,n);assert.equal(files.length,n);const c=await pool.connect();await c.query('BEGIN');
 try{for(const [i,file]of files.entries()){const sql=(await fs.readFile('/legacy-fixture/'+file,'utf8')).replace(/\r\n?/g,'\n'),hash=createHash('sha256').update(sql).digest('hex');assert.equal(hash,bundle.manifest.legacy169[i].checksum_sha256);await c.query(parseCommonSql(sql).body);await c.query('INSERT INTO schema_migrations(version,checksum_sha256)VALUES($1,$2)',[file.slice(0,4),hash]);}await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function readonly(pool,action){const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await c.query('SET LOCAL search_path=pg_catalog,public');const result=await action(c);await c.query('ROLLBACK');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function businessSnapshot(pool){
 const rows=(await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('schema_stream_executions','schema_stream_observations') ORDER BY tablename")).rows;
 const result={};for(const {tablename} of rows){assert.match(tablename,/^[a-z_][a-z0-9_]*$/);result[tablename]=(await pool.query('SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,\'[]\')) h FROM public."'+tablename+'" t')).rows[0].h;}return result;
}
