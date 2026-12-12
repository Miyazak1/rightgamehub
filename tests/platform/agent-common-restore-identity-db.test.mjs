// Database clones test only the maintenance identity protocol. Archive bytes,
// pg_restore and restored application HTTP are verified by the full restore lab.
import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';
import {admin,root,legacy,businessSnapshot} from './agent-common-contract-fixtures.mjs';
import {applyVerifiedCommonSchema,adoptLegacyCommonSchema} from '../../apps/api/src/agent-common-schema-contract.mjs';
import {applyCommonEvolution as apply,inspectCommonEvolution as inspect,captureCommonRestoreSource as capture,restoreCommonEvolutionIdentity as restore} from '../../apps/api/src/agent-common-schema-evolution.mjs';
const {Pool}=createRequire('/app/apps/api/package.json')('pg'),checks=[],archiveSha256='a'.repeat(64);
const proxy=(pool,handler)=>({async connect(){const c=await pool.connect();return {release:(...args)=>c.release(...args),query:(sql,p)=>handler(c,sql,p)};}});
const oldFrame=async pool=>({executions:(await pool.query('SELECT * FROM schema_stream_executions ORDER BY ordinal')).rows,observations:(await pool.query('SELECT * FROM schema_stream_observations ORDER BY checked_at,id')).rows,transitions:(await pool.query('SELECT * FROM schema_stream_transitions ORDER BY revision')).rows});
const business=async pool=>Object.fromEntries(Object.entries(await businessSnapshot(pool)).filter(([k])=>!k.startsWith('schema_stream_')));
test('explicit restore identity preserves retained evidence under ordinary PG ownership',{timeout:600000},async()=>{
 const role='qa_restore_identity_'+randomBytes(7).toString('hex'),databases=[],pools=new Set();
 await admin.query('CREATE ROLE "'+role+'" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 const open=name=>{const url=new URL(process.env.QA_LEDGER_TEST_URL);url.username=role;url.pathname='/'+name;const p=new Pool({connectionString:url.href,max:3});pools.add(p);return p;};
 const close=async p=>{await p.end();pools.delete(p);};
 const create=async template=>{const name='qa_restore_identity_'+randomBytes(12).toString('hex');await admin.query('CREATE DATABASE "'+name+'" OWNER "'+role+'"'+(template?' TEMPLATE "'+template+'"':''));databases.push(name);return name;};
 try{
  for(const origin of ['stream90','legacy169'])for(const revision of [2,3]){
   const sourceName=await create(),source=open(sourceName);if(origin==='stream90')await applyVerifiedCommonSchema({pool:source,root});else{await legacy(source,169);await adoptLegacyCommonSchema({pool:source,root});}
   await apply({pool:source,root,targetRelease:'common-release-000'+revision});const captured=await capture({pool:source,root}),history=await oldFrame(source),before=await business(source);await close(source);
   const targetName=await create(sourceName),target=open(targetName);
   assert.deepEqual((await target.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0],{rolsuper:false,rolcreatedb:false,rolcreaterole:false,rolinherit:false,rolbypassrls:false});
   await assert.rejects(inspect({pool:target,root}),/COMMON_(EVOLUTION_TRANSITIONS_INVALID|OBSERVATION_ANCHOR_MISMATCH)/);
   await assert.rejects(apply({pool:target,root}),/COMMON_(EVOLUTION_TRANSITIONS_INVALID|OBSERVATION_ANCHOR_MISMATCH)/);
   const args={pool:target,root,source:captured,archiveSha256};
   for(const change of [x=>x.source.lineageSha256='0'.repeat(64),x=>x.source.sourceContractSha256='0'.repeat(64),x=>x.source.legacyHistorySha256='0'.repeat(64),x=>x.source.lineagePrefix.transitions++,x=>x.archiveSha256='invalid',x=>x.verified=true]){
    const changed={...args,source:structuredClone(captured)};change(changed);await assert.rejects(restore(changed),/COMMON_RESTORE_/);assert.deepEqual(await oldFrame(target),history);assert.deepEqual(await business(target),before);
   }
   const failed=proxy(target,(c,sql,p)=>{if(sql.startsWith('INSERT INTO public.schema_stream_restore_bindings'))throw Error('fixture binding insert failure');return c.query(sql,p);});
   await assert.rejects(restore({...args,pool:failed}),/fixture binding insert failure/);assert.deepEqual(await oldFrame(target),history);assert.deepEqual(await business(target),before);
   assert.equal((await target.query("SELECT to_regclass('public.schema_stream_restore_bindings') IS NOT NULL present")).rows[0].present,revision===3);
   let ddl=0;const lost=proxy(target,async(c,sql,p)=>{if(sql.includes('CREATE TABLE schema_stream_restore_bindings'))ddl++;const result=await c.query(sql,p);if(sql==='COMMIT')throw Error('fixture committed acknowledgement lost');return result;});
   await assert.rejects(restore({...args,pool:lost}),/COMMON_COMMIT_UNCERTAIN/);
   assert.equal(ddl,revision===2?1:0);const verified=await inspect({pool:target,root});assert.equal(verified.revision,3);assert.equal(verified.restoreIdentity.bindings,1);assert.notEqual(verified.sourceSnapshotSha256,captured.sourceSnapshotSha256);
   assert.deepEqual(await business(target),before);const after=await oldFrame(target);for(const key of Object.keys(history))assert.deepEqual(after[key].slice(0,history[key].length),history[key]);
   assert.deepEqual((await apply({pool:target,root})).applied,[]);await assert.rejects(restore(args),/COMMON_RESTORE_SOURCE_LINEAGE_MISMATCH/);
   for(const sql of ['UPDATE schema_stream_restore_bindings SET binding_ordinal=binding_ordinal','DELETE FROM schema_stream_restore_bindings','TRUNCATE schema_stream_restore_bindings'])await assert.rejects(target.query(sql),/immutable/);
   const secondSource=await capture({pool:target,root});const firstBinding=(await target.query('SELECT * FROM schema_stream_restore_bindings')).rows;await close(target);
   const nextName=await create(targetName),next=open(nextName);await assert.rejects(inspect({pool:next,root}),/COMMON_RESTORE_BINDINGS_INVALID/);
   const recovered=await restore({pool:next,root,source:secondSource,archiveSha256:'b'.repeat(64)});assert.equal(recovered.restoreIdentity.bindings,2);assert.equal(recovered.oldLineageRowsUnchanged,true);assert.deepEqual(recovered.applied,[]);
   assert.deepEqual((await next.query('SELECT * FROM schema_stream_restore_bindings WHERE binding_ordinal=1')).rows,firstBinding);assert.deepEqual(await business(next),before);await close(next);
   checks.push({origin,sourceRevision:revision,targetRevision:3,ordinaryOwner:true,copiedLedgerRefused:true,negativeInputs:6,failedInsertRolledBack:true,commitUncertaintyReconciledWithoutRetry:true,repeatedRestoreChain:true,allOldRowsPreserved:true});
  }
  console.log(JSON.stringify({result:'PUBLIC_RESTORE_IDENTITY_DATABASE_ACCEPTED',checks,modelsInvoked:false,archiveRestoreCovered:false,onlineTouched:false}));
 }finally{for(const p of pools)await p.end();for(const name of databases.reverse())await admin.query('DROP DATABASE "'+name+'"');await admin.query('DROP ROLE "'+role+'"');await admin.end();}
});
