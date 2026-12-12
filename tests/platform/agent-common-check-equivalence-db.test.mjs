import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';
import {admin,root,fixture,businessSnapshot} from './agent-common-contract-fixtures.mjs';import {setup} from './agent-public-assembly-fixtures.mjs';
import {inspectCommonEvolution} from '../../apps/api/src/agent-common-schema-evolution.mjs';
const checks=[],quote=v=>'"'+v.replaceAll('"','""')+'"';
test('actual PostgreSQL CHECK reparse is accepted without accepting weakened constraints or changing rows',{timeout:300000},async()=>{
 const role='qa_check_'+randomBytes(8).toString('hex');await admin.query('CREATE ROLE '+quote(role)+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 try{for(const origin of ['stream90','legacy169'])await fixture(async administrative=>{
  const database=(await administrative.query('SELECT current_database() name')).rows[0].name;await administrative.query('ALTER DATABASE '+quote(database)+' OWNER TO '+quote(role));
  const {Pool}=createRequire('/app/apps/api/package.json')('pg'),url=new URL(process.env.QA_LEDGER_TEST_URL);url.username=role;url.pathname='/'+database;const pool=new Pool({connectionString:url.href,max:3});
  try{
   await setup(pool,origin);const before=await businessSnapshot(pool),observations=(await pool.query('SELECT * FROM schema_stream_observations ORDER BY checked_at,id')).rows,transitions=(await pool.query('SELECT * FROM schema_stream_transitions ORDER BY revision')).rows;
   const initial=await inspectCommonEvolution({pool,root});assert.equal(initial.normalizedConstraintGroups.length,0);
   const rows=(await pool.query(`SELECT r.relname AS table_name,c.conname,pg_get_constraintdef(c.oid,false) definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
    WHERE n.nspname='public' AND r.relname=ANY($1::text[]) AND c.contype='c' ORDER BY r.relname,c.conname`,[['multiplayer_game_modes','multiplayer_rule_submissions']])).rows;
   const replace=async(row,definition)=>{const c=await pool.connect();try{await c.query('BEGIN');await c.query('ALTER TABLE public.'+quote(row.table_name)+' DROP CONSTRAINT '+quote(row.conname));await c.query('ALTER TABLE public.'+quote(row.table_name)+' ADD CONSTRAINT '+quote(row.conname)+' '+definition);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
   for(const row of rows)await replace(row,row.definition);
   const reparsed=await inspectCommonEvolution({pool,root});assert.equal(reparsed.commonContractVerified,true);assert.equal(reparsed.contractSha256,initial.contractSha256);assert.equal(reparsed.normalizedConstraintGroups.length,2);assert.notEqual(reparsed.rawCatalogSha256,initial.rawCatalogSha256);
   assert.deepEqual(await businessSnapshot(pool),before);checks.push({case:origin+'-real-check-reparse-retains-original-logical-contract-and-all-business-rows'});
   const candidate=rows.find(r=>r.table_name==='multiplayer_game_modes');assert(candidate);
   await replace(candidate,'CHECK (true)');await assert.rejects(inspectCommonEvolution({pool,root}),e=>e.code==='COMMON_PUBLIC_SCHEMA_DRIFT');await replace(candidate,candidate.definition);
   assert.equal((await inspectCommonEvolution({pool,root})).commonContractVerified,true);checks.push({case:origin+'-weakened-check-rejected-without-row-or-authority-changes'});
   await replace(candidate,candidate.definition+' NOT VALID');await assert.rejects(inspectCommonEvolution({pool,root}),e=>e.code==='COMMON_PUBLIC_SCHEMA_DRIFT');await replace(candidate,candidate.definition);
   assert.equal((await inspectCommonEvolution({pool,root})).commonContractVerified,true);checks.push({case:origin+'-unvalidated-check-rejected-even-with-identical-expression'});
   assert.deepEqual(await businessSnapshot(pool),before);assert.deepEqual((await pool.query('SELECT * FROM schema_stream_observations ORDER BY checked_at,id')).rows,observations);assert.deepEqual((await pool.query('SELECT * FROM schema_stream_transitions ORDER BY revision')).rows,transitions);
  }finally{await pool.end();}
 });console.log(JSON.stringify({result:'PUBLIC_CHECK_EQUIVALENCE_DATABASE_ACCEPTED',checks,ordinaryDatabaseRole:true,oldObservationsAndTransitionsUnchanged:true,modelsInvoked:false,oldTasksRetried:false,onlineTouched:false}));}
 finally{await admin.query('DROP ROLE '+quote(role));await admin.end();}
});
