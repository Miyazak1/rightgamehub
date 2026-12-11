import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {randomBytes,randomUUID,createHash} from 'node:crypto';import {createRequire} from 'node:module';
import {applyCommonSchema,inspectCommonSchema,loadCommonSchemaBundle,parseCommonSql} from '../../apps/api/src/agent-common-schema.mjs';
const root=path.resolve(import.meta.dirname,'../..'),url=new URL(process.env.QA_LEDGER_TEST_URL??'postgresql://invalid/invalid');
assert.equal(process.env.QA_LEDGER_TEST_ISOLATED,'1');assert.equal(url.hostname,'127.0.0.1');assert.equal(url.username,'qa_ledger_test');assert.match(url.pathname,/^\/qa_ledger_test_[a-f0-9]{32}$/);
assert.equal(process.env.COMMON_LEGACY_FIXTURE_CATALOG,'/legacy-fixture');
const {Pool}=createRequire('/app/apps/api/package.json')('pg'),admin=new Pool({connectionString:url.href,max:1}),bundle=await loadCommonSchemaBundle(root),checks=[];
const quote=s=>'"'+s.replaceAll('"','""')+'"',sha=s=>createHash('sha256').update(s).digest('hex');
async function fixture(action){
 const name='qa_common_'+randomBytes(16).toString('hex');await admin.query('CREATE DATABASE '+quote(name));const u=new URL(url);u.pathname='/'+name;const pool=new Pool({connectionString:u.href,max:4});
 try{return await action(pool);}finally{await pool.end();assert.match(name,/^qa_common_[a-f0-9]{32}$/);await admin.query('DROP DATABASE '+quote(name));await admin.query('CHECKPOINT');console.log(JSON.stringify({fixtureFinished:checks.at(-1)?.case??'initial'}));}
}
async function legacy(pool,n){
 const files=(await fs.readdir('/legacy-fixture')).filter(f=>/^\d{4}_.*\.sql$/.test(f)).sort().slice(0,n);assert.equal(files.length,n);await pool.query('BEGIN');
 try{for(const [i,file]of files.entries()){const sql=(await fs.readFile('/legacy-fixture/'+file,'utf8')).replace(/\r\n?/g,'\n');assert.equal(sha(sql),bundle.manifest.legacy169[i].checksum_sha256);await pool.query(parseCommonSql(sql).body);await pool.query('INSERT INTO schema_migrations(version,checksum_sha256)VALUES($1,$2)',[file.slice(0,4),sha(sql)]);}await pool.query('COMMIT');}catch(e){await pool.query('ROLLBACK');throw e;}
}
async function snapshot(pool,projection){
 const definitions=projection??(await pool.query("SELECT c.table_name,array_agg(c.column_name::text ORDER BY c.ordinal_position) AS columns FROM information_schema.columns c JOIN pg_tables t ON t.schemaname=c.table_schema AND t.tablename=c.table_name WHERE c.table_schema='public' GROUP BY c.table_name ORDER BY c.table_name")).rows;
 const hashes={};for(const t of definitions){hashes[t.table_name]=(await pool.query('SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,\'[]\')) h FROM (SELECT '+t.columns.map(quote).join(',')+' FROM public.'+quote(t.table_name)+') t')).rows[0].h;}return{definitions,hashes};
}
async function addAuditFixture(pool){
 const operator=randomUUID(),agent=randomUUID(),other=randomUUID();await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Fixture operator','admin'),($2,'Other fixture user','user')",[operator,other]);
 const setup=await pool.connect();try{await setup.query('BEGIN');await setup.query("INSERT INTO users(id,display_name,account_type)VALUES($1,'Fixture agent','agent')",[agent]);
  await setup.query("INSERT INTO agent_accounts(user_id,provision_key,provision_digest,operator_user_id,badge_label,operator_label,capabilities)VALUES($1,$2,repeat('a',64),$3,'AI 助手','Isolated schema fixture','{}')",[agent,'schema-'+randomUUID(),operator]);
  const behavior=randomUUID();await setup.query("INSERT INTO agent_behavior_profiles(id,agent_user_id,version,schema_version,profile,created_by_user_id)VALUES($1,$2,1,'agent-behavior-v1',$3,$4)",[behavior,agent,{schemaVersion:'agent-behavior-v1',core:{},modules:{}},operator]);await setup.query('INSERT INTO agent_behavior_profile_assignments(agent_user_id,active_profile_id,updated_by_user_id)VALUES($1,$2,$3)',[agent,behavior,operator]);await setup.query('COMMIT');
 }catch(e){await setup.query('ROLLBACK');throw e;}finally{setup.release();}
 const workflow='schema.fixture',manifest={schemaVersion:'agent-workflow-v1',workflowKey:workflow,workflowVersion:1,stages:[{key:'prepare',kind:'deterministic'}]};
 await pool.query("INSERT INTO agent_workflow_definitions(workflow_key,workflow_version,schema_version,manifest_json,manifest_sha256,runtime_min_version,created_by_user_id)VALUES($1,1,'agent-workflow-v1',$2,repeat('b',64),'1',$3)",[workflow,manifest,operator]);
 const runs=[randomUUID(),randomUUID()],stages=[randomUUID(),randomUUID()];
 for(let i=0;i<2;i++){
  await pool.query(`INSERT INTO agent_runs(id,agent_user_id,workflow_key,workflow_version,manifest_sha256,trigger_kind,idempotency_key,behavior_profile_id,policy_profile_id,capability_snapshot,config_snapshot,input_json,input_sha256,budget_json)
   SELECT $1,$2,$3,1,repeat('b',64),'manual',$4,b.active_profile_id,p.active_policy_profile_id,'{}','{}','{}',repeat('c',64),'{}' FROM agent_behavior_profile_assignments b JOIN agent_policy_profile_assignments p ON p.agent_user_id=b.agent_user_id WHERE b.agent_user_id=$2`,[runs[i],agent,workflow,'fixture-'+randomUUID()]);
  await pool.query("INSERT INTO agent_run_stages(id,run_id,stage_key,ordinal,kind,status,max_attempts,timeout_seconds,input_sha256)VALUES($1,$2,'prepare',0,'deterministic','queued',1,60,repeat('c',64))",[stages[i],runs[i]]);
 }
 const insert=async({who=agent,stage=stages[0],request=randomUUID()}={})=>pool.query("INSERT INTO agent_runtime_operator_actions(id,agent_user_id,operator_user_id,run_id,stage_id,request_id,action_type,reason,precondition_json,result_json)VALUES($1,$2,$3,$4,$5,$6,'expired-stage.recover','Isolated immutable audit check','{}','{}')",[randomUUID(),who,operator,runs[0],stage,request]);
 await insert();await assert.rejects(insert({who:other}),/another agent/);await assert.rejects(insert({stage:stages[1]}),/another run/);
 for(const sql of ["UPDATE agent_runtime_operator_actions SET reason='attempt to change an audit row'",'DELETE FROM agent_runtime_operator_actions','TRUNCATE agent_runtime_operator_actions'])await assert.rejects(pool.query(sql),/immutable/);
 assert.equal((await pool.query('SELECT count(*)::int n FROM agent_runtime_operator_actions')).rows[0].n,1);
}
test('independent nonpaper stream on fresh isolated PostgreSQL', {timeout:240000},async()=>{
 try{
  await fixture(async pool=>{
   const first=await applyCommonSchema({pool,root});assert.equal(first.baseApplied,69);assert.equal(first.applied.length,90);assert.equal(first.commonContractVerified,false);
   assert.equal((await pool.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,69);
   assert.equal((await pool.query('SELECT count(*)::int n FROM schema_stream_executions')).rows[0].n,90);
   assert.equal((await pool.query("SELECT count(*)::int n FROM pg_tables WHERE schemaname='public' AND (tablename LIKE 'agent_paper_%' OR tablename LIKE 'paper_study_%')")).rows[0].n,0);
   assert.equal((await pool.query("SELECT to_regprocedure('public.reject_agent_paper_research_mutation()') IS NULL AS absent")).rows[0].absent,true);
   const before=await snapshot(pool),second=await applyCommonSchema({pool,root});assert.deepEqual(second.applied,[]);assert.deepEqual((await snapshot(pool,before.definitions)).hashes,before.hashes);
   const state=await inspectCommonSchema({pool,root});assert.equal(state.executionHistoryComplete,true);assert.equal(state.readyToDeploy,false);
   for(const sql of ['DELETE FROM schema_stream_executions','UPDATE schema_stream_executions SET ordinal=ordinal','TRUNCATE schema_stream_executions','TRUNCATE schema_stream_observations'])await assert.rejects(pool.query(sql),/immutable/);
   await addAuditFixture(pool);checks.push({case:'empty-bootstrap-idempotence-and-audit-scope',base:69,units:90,noDedicatedPaperObjects:true});
  });
  await fixture(async pool=>{
   await legacy(pool,69);await pool.query("INSERT INTO users(id,display_name,role,can_publish)VALUES($1,'Retained main administrator','admin',true)",[randomUUID()]);const before=await snapshot(pool);const result=await applyCommonSchema({pool,root});assert.equal(result.baseApplied,0);assert.equal(result.applied.length,90);assert.deepEqual((await snapshot(pool,before.definitions)).hashes,before.hashes);checks.push({case:'main69-original-columns-and-rows-preserved',tables:before.definitions.length});
  });
  await fixture(async pool=>{
   await legacy(pool,169);await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Retained legacy operator','admin')",[randomUUID()]);const before=await snapshot(pool);const seen=await inspectCommonSchema({pool,root});assert.equal(seen.profile,'legacy169');assert.equal(seen.commonContractVerified,false);await assert.rejects(applyCommonSchema({pool,root}),/COMMON_LEGACY_OBSERVATION_REQUIRED/);assert.deepEqual((await snapshot(pool,before.definitions)).hashes,before.hashes);assert.equal((await pool.query("SELECT to_regclass('public.schema_stream_executions') IS NULL AS absent")).rows[0].absent,true);checks.push({case:'full-legacy169-readonly-no-ddl-no-fake-receipts',tables:before.definitions.length});
  });
  await fixture(async pool=>{await legacy(pool,166);await assert.rejects(applyCommonSchema({pool,root}),/COMMON_LEGACY_PROFILE_UNSUPPORTED/);assert.equal((await pool.query("SELECT to_regclass('public.schema_stream_executions') IS NULL AS absent")).rows[0].absent,true);checks.push({case:'partial-legacy166-refused'});});
  await fixture(async pool=>{await legacy(pool,69);await pool.query("UPDATE schema_migrations SET checksum_sha256=repeat('0',64) WHERE version='0069'");await assert.rejects(applyCommonSchema({pool,root}),/COMMON_LEGACY_CHECKSUM_MISMATCH/);checks.push({case:'legacy-checksum-tamper-refused'});});
  await fixture(async pool=>{await legacy(pool,69);await pool.query('CREATE TABLE agent_runtime_operator_actions(collision boolean)');const before=await snapshot(pool);await assert.rejects(applyCommonSchema({pool,root}),/COMMON_NEW_OBJECT_COLLISION/);assert.deepEqual((await snapshot(pool,before.definitions)).hashes,before.hashes);checks.push({case:'object-collision-refused-before-ddl'});});
  await fixture(async pool=>{
   await legacy(pool,69);const before=await snapshot(pool);
   await pool.query("CREATE FUNCTION fixture_block_unit() RETURNS event_trigger LANGUAGE plpgsql AS $$BEGIN IF position('CREATE TABLE agent_runtime_operator_actions' in current_query())>0 THEN RAISE EXCEPTION 'fixture unit failure'; END IF; END;$$; CREATE EVENT TRIGGER fixture_fail_unit ON ddl_command_start WHEN TAG IN ('CREATE TABLE') EXECUTE FUNCTION fixture_block_unit();");
   await assert.rejects(applyCommonSchema({pool,root}),/fixture unit failure/);assert.deepEqual((await snapshot(pool,before.definitions)).hashes,before.hashes);assert.equal((await pool.query("SELECT to_regclass('public.schema_stream_executions') IS NULL AND to_regclass('public.tool_change_watches') IS NULL AS absent")).rows[0].absent,true);checks.push({case:'mid-suffix-failure-rolls-back-all-common-sql-and-receipts'});
  });
  await fixture(async pool=>{
   await legacy(pool,69);const c=await pool.connect();await c.query("SELECT pg_advisory_lock(hashtext('gamehub-schema-migrations'))");try{await assert.rejects(applyCommonSchema({pool,root}),/COMMON_MIGRATION_BUSY/);}finally{await c.query("SELECT pg_advisory_unlock(hashtext('gamehub-schema-migrations'))");c.release();}checks.push({case:'old-and-new-runner-lock-coordinates-no-retry'});
  });
  await fixture(async pool=>{
   let once=true;const ackLost={async connect(){const c=await pool.connect();return{release:()=>c.release(),async query(sql,params){const result=await c.query(sql,params);if(sql==='COMMIT'&&once){once=false;throw Error('fixture lost acknowledgement');}return result;}};}};
   await assert.rejects(applyCommonSchema({pool:ackLost,root}),/COMMON_COMMIT_UNCERTAIN/);const before=await snapshot(pool);assert.deepEqual((await applyCommonSchema({pool,root})).applied,[]);assert.deepEqual((await snapshot(pool,before.definitions)).hashes,before.hashes);checks.push({case:'commit-ack-lost-explicit-reconcile-does-not-repeat-ddl'});
  });
  await fixture(async pool=>{
   await applyCommonSchema({pool,root});await pool.query('ALTER TABLE schema_stream_executions DISABLE TRIGGER schema_stream_executions_no_mutate');await assert.rejects(inspectCommonSchema({pool,root}),/COMMON_LEDGER_GUARD_CHANGED/);await pool.query('ALTER TABLE schema_stream_executions ENABLE TRIGGER schema_stream_executions_no_mutate');await pool.query("ALTER TABLE schema_stream_executions DISABLE TRIGGER schema_stream_executions_no_mutate; UPDATE schema_stream_executions SET payload_sha256=repeat('0',64) WHERE ordinal=1; ALTER TABLE schema_stream_executions ENABLE TRIGGER schema_stream_executions_no_mutate");await assert.rejects(inspectCommonSchema({pool,root}),/COMMON_EXECUTION_RECEIPT_CHANGED/);checks.push({case:'disabled-guard-and-forged-receipt-refused'});
  });
  await fixture(async pool=>{await applyCommonSchema({pool,root});await pool.query('ALTER TABLE schema_stream_observations ADD COLUMN forged boolean');await assert.rejects(inspectCommonSchema({pool,root}),/COMMON_LEDGER_SCHEMA_CHANGED/);checks.push({case:'ledger-schema-change-refused'});});
  await fixture(async pool=>{await applyCommonSchema({pool,root});await pool.query('CREATE RULE fixture_skip_receipt AS ON INSERT TO schema_stream_executions DO INSTEAD NOTHING');await assert.rejects(inspectCommonSchema({pool,root}),/COMMON_LEDGER_SCHEMA_CHANGED/);checks.push({case:'ledger-insert-rewrite-rule-refused'});});
  await fixture(async pool=>{await applyCommonSchema({pool,root});await pool.query('ALTER TABLE schema_stream_executions DISABLE TRIGGER schema_stream_executions_no_mutate; DELETE FROM schema_stream_executions WHERE ordinal=90; ALTER TABLE schema_stream_executions ENABLE TRIGGER schema_stream_executions_no_mutate');await assert.rejects(inspectCommonSchema({pool,root}),/COMMON_EXECUTION_PREFIX_UNSUPPORTED/);checks.push({case:'incomplete-common-receipts-refused-not-resumed'});});
  await fixture(async pool=>{await applyCommonSchema({pool,root});await pool.query("INSERT INTO schema_stream_observations(id,stream_id,source_snapshot_sha256,contract_sha256,collector_version,checked_at)VALUES($1,'agent-common-v1',repeat('0',64),repeat('0',64),'fixture',clock_timestamp())",[randomUUID()]);await assert.rejects(inspectCommonSchema({pool,root}),/COMMON_OBSERVATION_NOT_IMPLEMENTED/);checks.push({case:'observation-does-not-substitute-execution-history'});});
  await fixture(async pool=>{await legacy(pool,69);await pool.query('ALTER TABLE schema_migrations RENAME TO fixture_original_history; CREATE VIEW schema_migrations AS SELECT version,checksum_sha256 FROM fixture_original_history');await assert.rejects(applyCommonSchema({pool,root}),/COMMON_LEGACY_LEDGER_OBJECT_INVALID/);assert.equal((await pool.query("SELECT to_regclass('public.schema_stream_executions') IS NULL AS absent")).rows[0].absent,true);checks.push({case:'legacy-history-view-cannot-impersonate-real-ledger'});});
  await fixture(async pool=>{await applyCommonSchema({pool,root});for(const row of bundle.manifest.legacy169.slice(69))await pool.query('INSERT INTO schema_migrations(version,checksum_sha256)VALUES($1,$2)',[row.version,row.checksum_sha256]);await assert.rejects(inspectCommonSchema({pool,root}),/COMMON_MIXED_LEGACY_STREAM_UNSUPPORTED/);await assert.rejects(applyCommonSchema({pool,root}),/COMMON_LEGACY_OBSERVATION_REQUIRED/);checks.push({case:'counterfeit-legacy169-plus-common-receipts-never-adopts'});});
  await fixture(async pool=>{await legacy(pool,69);await pool.query("CREATE FUNCTION seed_agent_blog_foundation_capabilities() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'untracked fixture function'; END;$$");await assert.rejects(applyCommonSchema({pool,root}),/COMMON_NEW_FUNCTION_COLLISION/);assert.equal((await pool.query("SELECT prosrc LIKE '%untracked fixture function%' AS retained FROM pg_proc WHERE oid='seed_agent_blog_foundation_capabilities()'::regprocedure")).rows[0].retained,true);checks.push({case:'untracked-function-is-not-overwritten-by-replace-ddl'});});
  console.log(JSON.stringify({result:'ISOLATED_COMMON_SCHEMA_EXECUTION_ACCEPTED',serverVersion:(await admin.query('SHOW server_version')).rows[0].server_version,checks,realModelsInvoked:false,applicationStarted:false,readyToDeploy:false,fullCommonSchemaContractVerified:false}));
 }finally{await admin.end();}
});
