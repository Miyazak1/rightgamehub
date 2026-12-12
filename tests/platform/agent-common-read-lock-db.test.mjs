import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes} from 'node:crypto';import {createRequire} from 'node:module';
import {admin,root,fixture,legacy,businessSnapshot} from './agent-common-contract-fixtures.mjs';import {applyVerifiedCommonSchema,adoptLegacyCommonSchema} from '../../apps/api/src/agent-common-schema-contract.mjs';import {inspectCommonEvolution as inspect,applyCommonEvolution as apply} from '../../apps/api/src/agent-common-schema-evolution.mjs';
const {Pool}=createRequire('/app/apps/api/package.json')('pg'),checks=[];
const proxy=(pool,handler,releases=[])=>({async connect(){const c=await pool.connect();return{query:(sql,p)=>handler(c,sql,p),release(destroy){releases.push(destroy);c.release(destroy);}};}});
test('actual read-only schema inspections coexist while old and new writers remain exclusive',{timeout:300000},async()=>{
 const role='qa_read_lock_'+randomBytes(8).toString('hex');await admin.query('CREATE ROLE "'+role+'" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 try{for(const origin of ['stream90','legacy169'])await fixture(async database=>{
  const name=(await database.query('SELECT current_database() name')).rows[0].name;await database.query('ALTER DATABASE "'+name+'" OWNER TO "'+role+'"');const url=new URL(process.env.QA_LEDGER_TEST_URL);url.username=role;url.pathname='/'+name;const pool=new Pool({connectionString:url.href,max:6});
  try{
   if(origin==='stream90')await applyVerifiedCommonSchema({pool,root});else{await legacy(pool,169);await adoptLegacyCommonSchema({pool,root});}await apply({pool,root});const before=await businessSnapshot(pool);
   let entered=0,releaseGate,gotBoth;const gate=new Promise(r=>releaseGate=r),both=new Promise(r=>gotBoth=r),releases=[];
   const concurrent=proxy(pool,async(c,sql,p)=>{if(sql==='SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'){if(++entered===2)gotBoth();await gate;assert.equal((await c.query('SHOW transaction_read_only')).rows[0].transaction_read_only,'on');}return c.query(sql,p);},releases);
   const inspections=[inspect({pool:concurrent,root}),inspect({pool:concurrent,root})];
   try{await Promise.race([both,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('SHARED_READERS_DID_NOT_COEXIST')),10000);timer.unref();})]);await assert.rejects(apply({pool,root}),/COMMON_MIGRATION_BUSY/);const old=await pool.connect();try{assert.equal((await old.query("SELECT pg_try_advisory_lock(hashtext('gamehub-schema-migrations')) acquired")).rows[0].acquired,false);}finally{old.release();}}finally{releaseGate();}
   const states=await Promise.all(inspections);assert(states.every(s=>s.revision===3&&s.commonContractVerified));assert.deepEqual(releases,[false,false]);assert.deepEqual((await apply({pool,root})).applied,[]);checks.push({origin,case:'two-real-readonly-inspections-overlap-and-block-old-and-new-writers'});
   const old=await pool.connect();await old.query("SELECT pg_advisory_lock(hashtext('gamehub-schema-migrations'))");try{await assert.rejects(inspect({pool,root}),/COMMON_MIGRATION_BUSY/);await assert.rejects(apply({pool,root}),/COMMON_MIGRATION_BUSY/);}finally{await old.query("SELECT pg_advisory_unlock(hashtext('gamehub-schema-migrations'))");old.release();}checks.push({origin,case:'original-migration-writer-still-blocks-readers-and-writers-with-no-retry'});
   for(const fault of ['acquire','commit','unlock']){
    const released=[],faulted=proxy(pool,async(c,sql,p)=>{const result=await c.query(sql,p);if(fault==='acquire'&&sql.includes('pg_try_advisory_lock_shared')||fault==='commit'&&sql==='COMMIT'||fault==='unlock'&&sql.includes('pg_advisory_unlock_shared'))throw Error('fixture lost '+fault+' reply');return result;},released);
    await assert.rejects(inspect({pool:faulted,root}),fault==='commit'?/COMMON_COMMIT_UNCERTAIN/:fault==='unlock'?/COMMON_LOCK_RELEASE_UNCERTAIN/:/fixture lost acquire reply/);assert.deepEqual(released,[true]);await new Promise(r=>setTimeout(r,50));assert.deepEqual((await apply({pool,root})).applied,[]);
   }
   assert.deepEqual(await businessSnapshot(pool),before);checks.push({origin,case:'uncertain-acquire-commit-unlock-connections-destroyed-no-session-lock-leaks-or-data-writes'});
  }finally{await pool.end();}
 });console.log(JSON.stringify({result:'PUBLIC_COMMON_READ_LOCK_DATABASE_ACCEPTED',checks,modelsInvoked:false,oldTasksRetried:false,onlineTouched:false}));}finally{await admin.query('DROP ROLE "'+role+'"');await admin.end();}
});
