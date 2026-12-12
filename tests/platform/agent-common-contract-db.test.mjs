import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID,randomBytes} from 'node:crypto';import {createRequire} from 'node:module';
import {admin,root,fixture,legacy,businessSnapshot} from './agent-common-contract-fixtures.mjs';
import {applyCommonSchema} from '../../apps/api/src/agent-common-schema.mjs';
import {inspectVerifiedCommonSchema as inspect,applyVerifiedCommonSchema as apply,adoptLegacyCommonSchema as adopt} from '../../apps/api/src/agent-common-schema-contract.mjs';
const checks=[],absent=async pool=>(await pool.query("SELECT to_regclass('public.schema_stream_observations') IS NULL AS absent")).rows[0].absent;
function proxy(pool,intercept){return {async connect(){const c=await pool.connect();return {release:()=>c.release(),query:(sql,params)=>intercept(c,sql,params)};}};}
test('positive public contract and observed legacy adoption on isolated databases',{timeout:600000},async()=>{
 const role='qa_contract_'+randomBytes(8).toString('hex');await admin.query('CREATE ROLE "'+role+'" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 try{
  await fixture(async pool=>{
   const first=await apply({pool,root});assert.equal(first.commonContractVerified,true);assert.equal(first.applied.length,90);assert.equal(first.readyToDeploy,false);
   const again=await apply({pool,root});assert.deepEqual(again.applied,[]);assert.equal(again.executionReceipts,90);assert.equal(again.observations,0);
   await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Normal append-only data use','admin')",[randomUUID()]);
   const sequences=(await pool.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S'")).rows;
   for(const s of sequences)await pool.query('SELECT nextval($1::regclass)',[s.relname]);
   assert.equal((await inspect({pool,root})).commonContractVerified,true);checks.push({case:'fresh-verified-atomic-execution-idempotence-data-and-sequence-use',records:first.recordsVerified});
  });
  await fixture(async pool=>{
   await legacy(pool,69);const seen=await inspect({pool,root});assert.equal(seen.profile,'base69');assert.equal(seen.baseContractVerified,true);assert.equal(seen.commonContractVerified,false);
   const before=(await pool.query('SELECT * FROM schema_migrations ORDER BY version')).rows;assert.equal((await apply({pool,root})).commonContractVerified,true);assert.deepEqual((await pool.query('SELECT * FROM schema_migrations ORDER BY version')).rows,before);checks.push({case:'exact69-contract-before-common-ddl-history-preserved'});
  });
  await fixture(async pool=>{
   await legacy(pool,69);await pool.query('ALTER TABLE users ADD COLUMN unexpected_fixture boolean');const before=await businessSnapshot(pool);await assert.rejects(apply({pool,root}),/COMMON_PUBLIC_SCHEMA_DRIFT/);assert.equal(await absent(pool),true);assert.deepEqual(await businessSnapshot(pool),before);checks.push({case:'base69-drift-refused-before-any-common-ddl'});
  });
  await fixture(async pool=>{
   await legacy(pool,169);await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Retained legacy operator','admin')",[randomUUID()]);const before=await businessSnapshot(pool);
   const read=await inspect({pool,root});assert.equal(read.profile,'legacy169');assert.equal(read.commonContractVerified,true);assert.equal(read.observations,0);assert.equal(await absent(pool),true);
   const first=await adopt({pool,root});assert.equal(first.observationWritten,true);assert.equal(first.executionReceipts,0);assert.equal(first.sqlUnitsExecuted,0);assert.equal(first.executionHistoryComplete,false);assert.equal(first.legacyObserved,true);assert.equal(first.readyToDeploy,false);
   const second=await adopt({pool,root});assert.equal(second.observationWritten,false);assert.equal(second.observationId,first.observationId);assert.deepEqual(await businessSnapshot(pool),before);
   assert.equal((await pool.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,169);assert.equal((await pool.query('SELECT count(*)::int n FROM schema_stream_executions')).rows[0].n,0);
   for(const sql of ['UPDATE schema_stream_observations SET collector_version=collector_version','DELETE FROM schema_stream_observations','TRUNCATE schema_stream_observations'])await assert.rejects(pool.query(sql),/immutable/);
   checks.push({case:'legacy169-live-readonly-contract-and-immutable-observation-not-execution',records:first.recordsVerified});
  });
  const drifts=[
   ['column','ALTER TABLE users ADD COLUMN unexpected_fixture boolean'],
   ['check','ALTER TABLE agent_runtime_operator_actions DROP CONSTRAINT agent_runtime_operator_actions_reason_check'],
   ['index','DROP INDEX agent_runtime_operator_actions_agent_created'],
   ['trigger','ALTER TABLE agent_runtime_operator_actions DISABLE TRIGGER agent_runtime_operator_actions_immutable'],
   ['function',"CREATE OR REPLACE FUNCTION enforce_agent_runtime_operator_action_scope() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RETURN NEW; END;$$"],
   ['owner','ALTER TABLE agent_runtime_operator_actions OWNER TO "'+role+'"'],
   ['table-acl','GRANT SELECT ON agent_runtime_operator_actions TO PUBLIC'],
   ['column-acl','GRANT SELECT(reason) ON agent_runtime_operator_actions TO PUBLIC'],
   ['rls','ALTER TABLE users ENABLE ROW LEVEL SECURITY'],
   ['rewrite-rule','CREATE RULE fixture_skip_action AS ON INSERT TO agent_runtime_operator_actions DO INSTEAD NOTHING'],
   ['incoming-fk','CREATE TABLE fixture_extra_reference(id uuid REFERENCES users(id))'],
  ];
  for(const [kind,sql] of drifts)await fixture(async pool=>{
   await legacy(pool,169);await pool.query(sql);const before=await businessSnapshot(pool);await assert.rejects(adopt({pool,root}),/COMMON_PUBLIC_SCHEMA_DRIFT/);assert.equal(await absent(pool),true);assert.deepEqual(await businessSnapshot(pool),before);checks.push({case:'legacy-'+kind+'-drift-refused-without-repair'});
  });
  await fixture(async pool=>{await legacy(pool,169);const s=(await pool.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S' ORDER BY c.relname LIMIT 1")).rows[0];assert(s);await pool.query('ALTER SEQUENCE "'+s.relname+'" INCREMENT BY 2');await assert.rejects(adopt({pool,root}),/COMMON_PUBLIC_SCHEMA_DRIFT/);assert.equal(await absent(pool),true);checks.push({case:'sequence-definition-drift-refused-current-value-not-used'});});
  await fixture(async pool=>{await legacy(pool,169);await pool.query("CREATE FUNCTION fixture_event() RETURNS event_trigger LANGUAGE plpgsql AS $$BEGIN RETURN; END;$$; CREATE EVENT TRIGGER fixture_event ON ddl_command_start EXECUTE FUNCTION fixture_event()");await assert.rejects(adopt({pool,root}),/COMMON_UNEXPECTED_EVENT_TRIGGER/);assert.equal(await absent(pool),true);checks.push({case:'enabled-event-trigger-refused'});});
  await fixture(async pool=>{
   await legacy(pool,169);await adopt({pool,root});await pool.query("INSERT INTO schema_stream_observations(id,stream_id,source_snapshot_sha256,contract_sha256,collector_version,checked_at)VALUES($1,'agent-common-v1',repeat('0',64),repeat('0',64),'fixture',clock_timestamp())",[randomUUID()]);await assert.rejects(inspect({pool,root}),/COMMON_OBSERVATION_ANCHOR_MISMATCH/);checks.push({case:'forged-observation-cannot-substitute-live-proof'});
  });
  await fixture(async pool=>{
   await legacy(pool,169);const first=await adopt({pool,root});await pool.query("ALTER TABLE schema_stream_observations DISABLE TRIGGER schema_stream_observations_no_mutate; UPDATE schema_stream_observations SET checked_at=checked_at-interval '10 minutes'; ALTER TABLE schema_stream_observations ENABLE TRIGGER schema_stream_observations_no_mutate");
   assert.equal((await inspect({pool,root})).commonContractVerified,true);const next=await adopt({pool,root});assert.equal(next.observationWritten,true);assert.notEqual(next.observationId,first.observationId);assert.equal(next.observations,2);assert.equal(next.executionReceipts,0);checks.push({case:'expired-anchor-retained-new-live-proof-appended'});
  });
  await fixture(async a=>{await legacy(a,169);await adopt({pool:a,root});const copied=(await a.query('SELECT * FROM schema_stream_observations')).rows[0];await fixture(async b=>{await legacy(b,169);await adopt({pool:b,root});await b.query('INSERT INTO schema_stream_observations(id,stream_id,source_snapshot_sha256,contract_sha256,collector_version,checked_at)VALUES($1,$2,$3,$4,$5,$6)',[copied.id,copied.stream_id,copied.source_snapshot_sha256,copied.contract_sha256,copied.collector_version,copied.checked_at]);await assert.rejects(inspect({pool:b,root}),/COMMON_OBSERVATION_ANCHOR_MISMATCH/);});checks.push({case:'copied-anchor-from-another-database-refused'});});
  await fixture(async pool=>{await legacy(pool,169);await adopt({pool,root});await pool.query('ALTER TABLE users ADD COLUMN drift_after_adoption boolean');await assert.rejects(inspect({pool,root}),/COMMON_PUBLIC_SCHEMA_DRIFT/);await assert.rejects(adopt({pool,root}),/COMMON_PUBLIC_SCHEMA_DRIFT/);checks.push({case:'prior-valid-anchor-does-not-hide-current-drift'});});
  await fixture(async pool=>{await legacy(pool,169);const c=await pool.connect();await c.query("SELECT pg_advisory_lock(hashtext('gamehub-schema-migrations'))");try{await assert.rejects(adopt({pool,root}),/COMMON_MIGRATION_BUSY/);}finally{await c.query("SELECT pg_advisory_unlock(hashtext('gamehub-schema-migrations'))");c.release();}assert.equal(await absent(pool),true);checks.push({case:'adoption-coordinates-old-migration-lock-no-retry'});});
  await fixture(async pool=>{await legacy(pool,169);const before=await businessSnapshot(pool),broken=proxy(pool,(c,sql,p)=>{if(sql.startsWith('INSERT INTO public.schema_stream_observations'))throw Error('fixture observation write failure');return c.query(sql,p);});await assert.rejects(adopt({pool:broken,root}),/fixture observation write failure/);assert.equal(await absent(pool),true);assert.deepEqual(await businessSnapshot(pool),before);checks.push({case:'failed-observation-write-rolls-back-new-metadata'});});
  await fixture(async pool=>{await legacy(pool,169);let lost=true;const broken=proxy(pool,async(c,sql,p)=>{const r=await c.query(sql,p);if(sql==='COMMIT'&&lost){lost=false;throw Error('fixture lost commit acknowledgement');}return r;});await assert.rejects(adopt({pool:broken,root}),/COMMON_COMMIT_UNCERTAIN/);const next=await adopt({pool,root});assert.equal(next.observations,1);assert.equal(next.observationWritten,false);assert.equal(next.executionReceipts,0);checks.push({case:'adoption-commit-uncertainty-no-automatic-repeat'});});
  await fixture(async pool=>{await legacy(pool,69);await assert.rejects(adopt({pool,root}),/COMMON_ADOPTION_REQUIRES_LEGACY169/);assert.equal(await absent(pool),true);checks.push({case:'main69-cannot-use-observation-instead-of-execution'});});
  await fixture(async pool=>{await legacy(pool,166);await assert.rejects(adopt({pool,root}),/COMMON_LEGACY_PROFILE_UNSUPPORTED/);await assert.rejects(inspect({pool,root}),/COMMON_LEGACY_PROFILE_UNSUPPORTED/);checks.push({case:'partial-legacy-refused-by-positive-verifier'});});
  for(const profile of ['fresh','legacy169'])await fixture(async pool=>{
   const name=(await pool.query('SELECT current_database() AS name')).rows[0].name;await pool.query('ALTER DATABASE "'+name+'" OWNER TO "'+role+'"');
   const {Pool}=createRequire('/app/apps/api/package.json')('pg'),u=new URL(process.env.QA_LEDGER_TEST_URL);u.pathname='/'+name;u.username=role;const limited=new Pool({connectionString:u.href,max:2});
   try{if(profile==='fresh')assert.equal((await apply({pool:limited,root})).commonContractVerified,true);else{await legacy(limited,169);assert.equal((await adopt({pool:limited,root})).commonContractVerified,true);}assert.equal((await limited.query("SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user")).rows[0].rolsuper,false);checks.push({case:profile+'-ordinary-owner-without-superuser-or-new-grants'});}finally{await limited.end();}
  });
  console.log(JSON.stringify({result:'ISOLATED_COMMON_CONTRACT_ACCEPTED',serverVersion:(await admin.query('SHOW server_version')).rows[0].server_version,checks,applicationStarted:false,realModelsInvoked:false,readyToDeploy:false}));
 }finally{await admin.query('DROP ROLE "'+role+'"');await admin.end();}
});
