import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';
import {admin,root} from './agent-common-contract-fixtures.mjs';
import {seedUnadoptedLegacy169} from './agent-public-unadopted-legacy-fixture.mjs';
import {captureReleaseDataState,assertReleaseDataUnchanged,assertReleaseInitializationReady} from '../../scripts/agent-public-release-data-state.mjs';
import {inspectPublicReleasePreflight} from '../../scripts/agent-public-release-preflight.mjs';
import {adoptLegacyCommonSchema} from '../../apps/api/src/agent-common-schema-contract.mjs';
import {applyCommonEvolution} from '../../apps/api/src/agent-common-schema-evolution.mjs';
import {loadPublicReleaseDriver} from '../../scripts/agent-public-release-driver.mjs';
const driver=process.env.PUBLIC_RELEASE_DRIVER_MANIFEST?loadPublicReleaseDriver(process.env.PUBLIC_RELEASE_DRIVER_MANIFEST):createRequire('/app/apps/api/package.json')('pg');
const {Pool,Query}=driver,base=new URL(process.env.QA_LEDGER_TEST_URL),suffix=randomBytes(8).toString('hex'),user='qa_release_'+suffix,names={api:'qa_release_api_'+suffix,qq:'qa_release_qq_'+suffix};
const pools={},identity={},cases=[];let administrator;
test('publication preflight uses actual readonly PostgreSQL snapshots and never grants missing visibility',{timeout:600000},async t=>{
 await admin.query('CREATE ROLE '+user+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS');
 try{
  for(const role of ['api','qq']){await admin.query('CREATE DATABASE '+names[role]+' OWNER '+user);const u=new URL(base);u.username=user;u.pathname='/'+names[role];pools[role]=new Pool({connectionString:u.href,max:3});identity[role]={pool:pools[role],database:names[role],user};}
  const u=new URL(base);u.pathname='/'+names.api;administrator=new Pool({connectionString:u.href,max:1});
  const f=await seedUnadoptedLegacy169(pools.api);
  for(const name of ['schema.sql','control-schema.sql','agent-schema.sql'])await pools.qq.query(fs.readFileSync('/qq-fixture-schema/'+name,'utf8'));
  await pools.qq.query("INSERT INTO mooyu_qq.settings(channel_id,policy_hash)VALUES('fixture-channel','retained');INSERT INTO mooyu_qq.control_settings(channel_id,bootstrap_hash,revision,login_revision,policy)VALUES('fixture-channel','retained',7,11,'{}');INSERT INTO mooyu_qq.messages(channel_id,message_id,user_id,input_text,fingerprint,status,reply,remote_message_id)VALUES('fixture-channel','1','fixture-actor','retained','retained','delivered','retained','2')");
  const marker='private-fixture-'+randomBytes(8).toString('hex');await pools.api.query('CREATE SCHEMA "retained-scope";CREATE TABLE "retained-scope"."odd""name"(value text,raw bytea);CREATE TABLE public.schema_stream_custom(value text);CREATE SEQUENCE public.retained_counter');
  await pools.api.query('INSERT INTO "retained-scope"."odd""name" VALUES($1,$2),($1,$2)',[marker,Buffer.from([0,255,10])]);await pools.api.query('INSERT INTO public.schema_stream_custom VALUES($1)',[marker]);
  const capture=()=>captureReleaseDataState({...identity.api,role:'api',Query}),preflight=()=>inspectPublicReleasePreflight({...identity,Query,root,lookAheadSeconds:900});
  const original=await capture(),qqOriginal=await captureReleaseDataState({...identity.qq,role:'qq',Query});
  await t.test('duplicate rows, unusual identifiers, custom schemas and sequence state are captured without row disclosure',async()=>{
   assertReleaseDataUnchanged(original,await capture());assert.equal(original.tables.find(x=>x.schema==='retained-scope'&&x.name==='odd"name').rows,2);assert(original.tables.some(x=>x.name==='schema_stream_custom'));assert(original.sequences.some(x=>x.name==='retained_counter'));assert(!JSON.stringify(original).includes(marker));assert.equal(original.privileges.superuser,false);assert.equal(original.privileges.bypassRls,false);assertReleaseInitializationReady(original);cases.push('streaming-duplicate-custom-schema-sequence-no-row-disclosure');
  });
  await t.test('raw169 preview is genuine, readonly and fixes exactly three common upgrade units',async()=>{
   const p=await preflight();assert.equal(p.clear,true);assert.equal(p.schema.revision,0);assert.equal(p.schema.observations,0);assert.equal(p.schema.executionReceipts,0);assert.equal(p.expectedSchema.revision,3);assert.equal(p.expectedSchema.observations,1);assert.equal(p.expectedSchema.executionReceipts,3);assert.deepEqual(p.unitIds,['common-0091-schema-transitions','common-0092-schema-transition-index','common-0093-restore-identity']);assert.equal(p.executionAuthorized,false);assert.equal(p.writerBarrierRequired,true);assert.equal(p.sequenceSnapshotAtomic,false);assertReleaseDataUnchanged(original,await capture());cases.push('genuine-raw169-readonly-common-plan');
  });
  await t.test('deleted duplicates and changed sequence state cannot pass preservation',async()=>{
   await pools.api.query('DELETE FROM "retained-scope"."odd""name" WHERE ctid IN (SELECT ctid FROM "retained-scope"."odd""name" LIMIT 1)');const changed=await capture();assert.throws(()=>assertReleaseDataUnchanged(original,changed),/PRESERVED_DATA_CHANGED/);
   await pools.api.query('INSERT INTO "retained-scope"."odd""name" VALUES($1,$2)',[marker,Buffer.from([0,255,10])]);assertReleaseDataUnchanged(original,await capture());
   const seq=original.sequences.find(x=>x.name==='retained_counter');await pools.api.query("SELECT nextval('public.retained_counter')");const sequenceChanged=await capture();assert.throws(()=>assertReleaseDataUnchanged(original,sequenceChanged),/PRESERVED_DATA_CHANGED/);
   await pools.api.query("SELECT setval('public.retained_counter',$1::bigint,$2)",[seq.lastValue,seq.isCalled]);assertReleaseDataUnchanged(original,await capture());cases.push('deleted-duplicate-and-sequence-state-refused');
  });
  await t.test('similarly named custom metadata, source privilege changes and forged evidence are refused',async()=>{
   await pools.api.query("UPDATE public.schema_stream_custom SET value='changed'");const changed=await capture();assert.throws(()=>assertReleaseDataUnchanged(original,changed),/PRESERVED_DATA_CHANGED/);await pools.api.query('UPDATE public.schema_stream_custom SET value=$1',[marker]);
   await admin.query('ALTER ROLE '+user+' INHERIT');const authorityChanged=await capture();assert.throws(()=>assertReleaseDataUnchanged(original,authorityChanged),/PRESERVED_DATA_CHANGED/);await admin.query('ALTER ROLE '+user+' NOINHERIT');
   const forged=structuredClone(original);forged.tables[0].rows++;assert.throws(()=>assertReleaseDataUnchanged(original,forged),/DATA_STATE_DIGEST_INVALID/);assertReleaseDataUnchanged(original,await capture());cases.push('custom-metadata-prefix-privilege-and-forgery-refused');
  });
  await t.test('stream limits and unavailable table privileges fail without granting access or leaking a transaction',async()=>{
   await assert.rejects(captureReleaseDataState({...identity.api,role:'api',Query,maximumRows:1}),/DATA_STREAM_LIMIT/);await assert.rejects(captureReleaseDataState({...identity.api,role:'api',Query,maximumRowBytes:8}),/DATA_STREAM_LIMIT/);
   await administrator.query('CREATE TABLE public.private_owner_row(value text)');try{await assert.rejects(capture(),e=>e.code==='PUBLIC_RELEASE_DATA_STREAM_FAILED'&&e.sqlState==='42501');}finally{await administrator.query('DROP TABLE public.private_owner_row');}
   assertReleaseDataUnchanged(original,await capture());assert.equal((await pools.api.query("SELECT count(*)::int n FROM pg_stat_activity WHERE datname=current_database() AND state LIKE 'idle in transaction%'")).rows[0].n,0);cases.push('bounded-stream-and-ungranted-visibility-refused');
  });
  await t.test('forced row security and foreign data are blocked before hidden or external rows can be omitted',async()=>{
   await pools.api.query('CREATE TABLE public.rls_guard(value int);INSERT INTO public.rls_guard VALUES(1);ALTER TABLE public.rls_guard ENABLE ROW LEVEL SECURITY;ALTER TABLE public.rls_guard FORCE ROW LEVEL SECURITY');await assert.rejects(capture(),/DATA_RLS_VISIBILITY_REQUIRED/);await pools.api.query('DROP TABLE public.rls_guard');
   await administrator.query('CREATE FOREIGN DATA WRAPPER qa_no_handler;CREATE SERVER qa_no_endpoint FOREIGN DATA WRAPPER qa_no_handler;CREATE FOREIGN TABLE public.external_guard(value int) SERVER qa_no_endpoint');await assert.rejects(capture(),/DATA_RELATION_REVIEW_REQUIRED/);await administrator.query('DROP SERVER qa_no_endpoint CASCADE;DROP FOREIGN DATA WRAPPER qa_no_handler');
   assertReleaseDataUnchanged(original,await capture());cases.push('rls-and-foreign-visibility-refused');
  });
  await t.test('queued QQ work, unsettled links and imminent schedules block the publication window',async()=>{
   await pools.qq.query("INSERT INTO mooyu_qq.messages(channel_id,message_id,user_id,input_text,fingerprint,status)VALUES('fixture-channel','pending','fixture-actor','new fixture','new fixture','queued')");assert.equal((await preflight()).clear,false);await pools.qq.query("DELETE FROM mooyu_qq.messages WHERE message_id='pending'");
   await pools.qq.query("INSERT INTO mooyu_qq.agent_links(channel_id,message_id,request_id,task_id,task_settled)VALUES('fixture-channel','1',gen_random_uuid(),gen_random_uuid(),false)");assert.equal((await preflight()).work.qq.counts.taskLinks,1);await pools.qq.query('DELETE FROM mooyu_qq.agent_links');
   const schedule=(await pools.api.query('SELECT id,next_fire_at::text AS next,updated_at::text AS updated FROM agent_schedules WHERE agent_user_id=$1',[f.agent])).rows[0];assert(schedule);await pools.api.query("UPDATE agent_schedules SET next_fire_at=now()+interval '2 minutes' WHERE id=$1",[schedule.id]);assert.equal((await preflight()).work.api.counts.agent_schedules,1);await pools.api.query('UPDATE agent_schedules SET next_fire_at=$1,updated_at=$2 WHERE id=$3',[schedule.next,schedule.updated,schedule.id]);
   assertReleaseDataUnchanged(original,await capture());assertReleaseDataUnchanged(qqOriginal,await captureReleaseDataState({...identity.qq,role:'qq',Query}));cases.push('qq-work-and-imminent-schedule-blocked');
  });
  await t.test('empty source initialization stops review before any default seeding or publication',async()=>{
   const rows=(await pools.api.query('SELECT to_jsonb(t) AS row FROM guess_baike_puzzles t')).rows.map(x=>x.row);await pools.api.query('DELETE FROM guess_baike_puzzles');await assert.rejects(preflight(),/SOURCE_INITIALIZATION_REVIEW_REQUIRED/);assert.equal((await pools.api.query('SELECT count(*)::int n FROM guess_baike_puzzles')).rows[0].n,0);await pools.api.query('INSERT INTO guess_baike_puzzles SELECT * FROM jsonb_populate_recordset(NULL::guess_baike_puzzles,$1::jsonb)',[JSON.stringify(rows)]);assertReleaseDataUnchanged(original,await capture());cases.push('empty-initialization-blocked-without-seeding');
  });
  await t.test('actual common adoption changes only exact excluded ledger tables and then produces a no-op upgrade plan',async()=>{
   await adoptLegacyCommonSchema({pool:pools.api,root});await applyCommonEvolution({pool:pools.api,root});assertReleaseDataUnchanged(original,await capture());const p=await preflight();assert.equal(p.clear,true);assert.equal(p.schema.revision,3);assert.deepEqual(p.unitIds,[]);assert.equal(p.schema.executionReceipts,3);assert.equal(p.schema.observations,1);cases.push('adopted-current-schema-noop-plan-and-exact-metadata-exclusion');
  });
  assertReleaseDataUnchanged(original,await capture());assertReleaseDataUnchanged(qqOriginal,await captureReleaseDataState({...identity.qq,role:'qq',Query}));
  console.log(JSON.stringify({result:'PUBLIC_RELEASE_PREFLIGHT_READONLY_DATABASE_ACCEPTED',major:original.major,cases,ordinaryRole:true,portableReleaseDriverTested:Boolean(process.env.PUBLIC_RELEASE_DRIVER_MANIFEST),driverVersion:driver.version??null,originalDataAndSequenceStatePreserved:true,permissionsGrantedByInspector:false,sourceBusinessWritesByInspector:false,sourceSchemaWritesByInspector:false,modelsInvoked:false,realQQUsed:false,oldTasksRetried:false,onlineTouched:false,productionExecutionAdapterComplete:false}));
 }finally{
  await administrator?.end();for(const p of Object.values(pools))await p.end();for(const name of Object.values(names))await admin.query('DROP DATABASE '+name);await admin.query('DROP ROLE '+user);await admin.end();
 }
});
