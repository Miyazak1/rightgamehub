import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {admin,root,fixture,businessSnapshot} from './agent-common-contract-fixtures.mjs';
import {setup,snapshot} from './agent-public-assembly-fixtures.mjs';
import {createPublicAgentComposition,createPublicAgentApplication} from '../../apps/api/src/agent-public-composition.mjs';
import {assertPublicStartupWindow,assertPublicConsumerStartupWindow,inspectPublicWorkWindow} from '../../apps/api/src/agent-public-startup-window.mjs';
import {acquirePublicReleaseFence,PUBLICATION_FENCE_KEY} from '../../shared/publication-fence.mjs';
const {Pool}=createRequire('/app/apps/api/package.json')('pg');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function startConsumer(env){
 const child=spawn(process.execPath,['--import','./tests/platform/agent-public-network-deny.mjs','apps/api/src/agent-interaction-worker-cli.mjs'],{cwd:root,env:{...process.env,...env},stdio:['ignore','pipe','pipe']});
 const state={stdout:'',stderr:''},exit=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
 child.stdout.on('data',bytes=>{state.stdout+=bytes;if(state.stdout.length>1024**2)child.kill('SIGKILL');});
 child.stderr.on('data',bytes=>{state.stderr+=bytes;if(state.stderr.length>1024**2)child.kill('SIGKILL');});
 const ready=async()=>{
  for(let i=0;i<200;i++){
   const line=state.stdout.split('\n').find(line=>line.startsWith('{')&&line.includes('"event":"consumer-started"'));
   if(line){const receipt=JSON.parse(line);assert.equal(receipt.startupWindowClear,true);assert.equal(receipt.oldTasksRetried,false);return receipt;}
   if(child.exitCode!==null||child.signalCode)throw Error('NEW_CONSUMER_EXITED_BEFORE_READY:'+state.stderr.slice(-1000));
   await delay(50);
  }
  throw Error('NEW_CONSUMER_READY_TIMEOUT');
 };
 const stop=async()=>{
  if(child.exitCode===null&&!child.signalCode)child.kill('SIGTERM');
  let timeout;try{
   const result=await Promise.race([exit,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('OWNED_CONSUMER_STOP_TIMEOUT')),10000);})]);
   return result;
  }finally{clearTimeout(timeout);if(child.exitCode===null&&!child.signalCode){child.kill('SIGKILL');await exit;}}
 };
 return {child,state,exit,ready,stop};
}
function noFetch(state){const line=state.stderr.split('\n').find(line=>line.startsWith('{"service":"isolated-network"'));assert(line,'owned consumer must exit through the network guard');assert.equal(JSON.parse(line).fetchAttempts,0);}

test('packaged consumer starts fenced before producer admission, without replaying retained work',{timeout:180000},async t=>{
 const role='qa_promotion_'+randomBytes(8).toString('hex');
 await admin.query('CREATE ROLE "'+role+'" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 try{
  for(const origin of ['stream90','legacy169'])await t.test(origin,async()=>{
   await fixture(async administratorPool=>{
    const name=(await administratorPool.query('SELECT current_database() AS name')).rows[0].name;
    await administratorPool.query('ALTER DATABASE "'+name+'" OWNER TO "'+role+'"');
    const url=new URL(process.env.QA_LEDGER_TEST_URL);url.username=role;url.pathname='/'+name;
    const pool=new Pool({connectionString:url.href,max:6}),qqName='qa_promotion_qq_'+randomBytes(12).toString('hex');
    await administratorPool.query('CREATE DATABASE "'+qqName+'" OWNER "'+role+'"');const qqURL=new URL(url);qqURL.pathname='/'+qqName;
    const qqPool=new Pool({connectionString:qqURL.href,max:2});let fence,consumer,producer,modelCalls=0;
    const cores=[];
    try{
     const f=await setup(pool,origin),before=await snapshot(pool),closedFetch=async()=>{modelCalls++;throw Error('REAL_PROVIDER_FORBIDDEN');};
     const newProducer=()=>{
      const core=createPublicAgentComposition({pool,env:f.env,root,practiceService:f.practiceService,providerAdapter:closedFetch});cores.push(core);
      const app=createPublicAgentApplication({composition:core,platformDependencies:{config:{nodeEnv:'test',requestBodyLimit:120000,corsOrigins:[],cloudSaveEnabled:false,gameShareSiteOrigin:'https://fixture.invalid'},database:{ping:async()=>{await pool.query('SELECT 1');return true;}},authService:f.auth}});
      return app;
     };
     producer=newProducer();await producer.ready();
     fence=await acquirePublicReleaseFence({apiPool:pool,qqPool});assert.equal((await fence.assertHeld()).held,true);
     const blockedBefore=await businessSnapshot(pool),blockedId=randomUUID();
     const blocked=await producer.inject({method:'POST',url:'/v1/me/assistant/messages',headers:{authorization:'Bearer '+f.tokens[f.owner]},payload:{requestId:blockedId,conversationId:randomUUID(),message:'记忆 设置：我希望回答采用简短句子'}});
     assert.equal(blocked.statusCode,503,blocked.body);assert.equal(blocked.json().error.code,'AGENT_PUBLIC_RELEASE_WINDOW_BUSY');assert.deepEqual(await businessSnapshot(pool),blockedBefore);
     await producer.close();producer=null;
     assert.equal((await assertPublicConsumerStartupWindow({pool})).clear,true);
     await assert.rejects(assertPublicStartupWindow({pool}),error=>error.code==='AGENT_PUBLIC_RELEASE_WINDOW_BUSY');
     assert.equal((await inspectPublicWorkWindow({pool,lookAheadSeconds:600})).clear,true);
     consumer=startConsumer({...f.env,NODE_ENV:'test',DATABASE_URL:url.href,OTP_HMAC_KEY:randomBytes(32).toString('hex'),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',REDIS_URL:'redis://127.0.0.1:6379'});
     await consumer.ready();await delay(250);assert.equal(consumer.child.exitCode,null);assert.equal((await fence.assertHeld()).held,true);
     assert.deepEqual(await businessSnapshot(pool),blockedBefore);assert.deepEqual(await snapshot(pool),before);
     await fence.release();fence=null;
     await assertPublicStartupWindow({pool});producer=newProducer();await producer.ready();
     const requestId=randomUUID(),body={requestId,conversationId:randomUUID(),message:'记忆 设置：我希望回答采用简短句子'},headers={authorization:'Bearer '+f.tokens[f.owner]};
     const accepted=await producer.inject({method:'POST',url:'/v1/me/assistant/messages',headers,payload:body});assert.equal(accepted.statusCode,200,accepted.body);
     const interactionId=accepted.json().data.interaction.id;let completed;
     for(let i=0;i<120;i++){completed=await f.repo.get(interactionId);if(['completed','failed','needs-review'].includes(completed.state))break;await delay(100);}
     assert.equal(completed.state,'completed',completed.error_code);assert(completed.result_json.memoryControl);
     const duplicate=await producer.inject({method:'POST',url:'/v1/me/assistant/messages',headers,payload:body});assert.equal(duplicate.statusCode,200,duplicate.body);assert.equal(duplicate.json().data.interaction.id,interactionId);
     assert.equal((await pool.query('SELECT count(*)::int n FROM agent_interactions WHERE id=$1',[interactionId])).rows[0].n,1);assert.deepEqual(await snapshot(pool),before);
     await producer.close();producer=null;
     // Owner loss is not an instruction to start producers. The already running
     // consumer remains idle; no producer or old task is restarted by its CLI.
     fence=await acquirePublicReleaseFence({apiPool:pool,qqPool});const idle=await businessSnapshot(pool);
     const ownerPid=(await administratorPool.query(`SELECT pid FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock'
       AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
       AND classid=($1::bigint >> 32)::oid AND objid=($1::bigint & 4294967295)::oid AND objsubid=1`,[PUBLICATION_FENCE_KEY])).rows[0].pid;
     await administratorPool.query('SELECT pg_terminate_backend($1)',[ownerPid]);await delay(250);await assert.rejects(fence.assertHeld());
     await fence.release();fence=null;await delay(250);assert.equal(consumer.child.exitCode,null);assert.deepEqual(await businessSnapshot(pool),idle);
     assert.equal((await consumer.stop()).code,0);noFetch(consumer.state);consumer=null;
     // A later ordinary process restart must still refuse retained queued work.
     const event=randomUUID(),retained=await f.repo.accept({agentId:f.agent,origin:{channel:'web',actorRef:f.owner,platformUserId:f.owner,conversationRef:randomUUID(),eventRef:event},input:{requestId:event,message:'Retained synthetic task, never retry'}});
     const retainedRows=(await pool.query('SELECT * FROM agent_interactions WHERE id=$1',[retained.id])).rows;
     consumer=startConsumer({...f.env,NODE_ENV:'test',DATABASE_URL:url.href,OTP_HMAC_KEY:randomBytes(32).toString('hex'),REDIS_URL:'redis://127.0.0.1:6379'});
     let timer;const exit=await Promise.race([consumer.exit,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('RETAINED_CONSUMER_EXIT_TIMEOUT')),10000);})]).finally(()=>clearTimeout(timer));
     assert.equal(exit.code,1);assert(!consumer.state.stdout.includes('"event":"consumer-started"'));assert(consumer.state.stderr.includes('AGENT_PUBLIC_RETAINED_WORK_REVIEW_REQUIRED'));noFetch(consumer.state);
     assert.deepEqual((await pool.query('SELECT * FROM agent_interactions WHERE id=$1',[retained.id])).rows,retainedRows);assert.deepEqual(await snapshot(pool),before);
     assert.equal((await inspectPublicWorkWindow({pool})).clear,false);assert.equal(modelCalls,0);
    }finally{
     await producer?.close().catch(()=>{});await consumer?.stop().catch(()=>{});await fence?.release().catch(()=>{});for(const core of cores)await core.close().catch(()=>{});
     await pool.end();await qqPool.end();await administratorPool.query('DROP DATABASE "'+qqName+'" WITH (FORCE)');
    }
   });
  });
  await t.test('publication horizon and outstanding question money stay read-only and block unsafe windows',async()=>{
   await fixture(async administratorPool=>{
    const name=(await administratorPool.query('SELECT current_database() AS name')).rows[0].name;await administratorPool.query('ALTER DATABASE "'+name+'" OWNER TO "'+role+'"');
    const url=new URL(process.env.QA_LEDGER_TEST_URL);url.username=role;url.pathname='/'+name;const pool=new Pool({connectionString:url.href,max:3});
    try{
     await setup(pool,'stream90');await pool.query("UPDATE agent_schedules SET next_fire_at=now()+interval '5 minutes'");
     const arranged=await businessSnapshot(pool);assert.equal((await inspectPublicWorkWindow({pool})).clear,true);
     const upcoming=await inspectPublicWorkWindow({pool,lookAheadSeconds:600});assert.equal(upcoming.clear,false);assert.equal(upcoming.counts.agent_schedules,1);assert.deepEqual(await businessSnapshot(pool),arranged);
     await pool.query("INSERT INTO research_qa_budgets(account_key,limit_micros,held_micros)VALUES('global',100,5)");
     const reserved=await businessSnapshot(pool),money=await inspectPublicWorkWindow({pool});assert.equal(money.clear,false);assert.equal(money.counts.research_qa_budgets,1);
     await assert.rejects(assertPublicConsumerStartupWindow({pool}),error=>error.code==='AGENT_PUBLIC_STARTUP_WORK_REVIEW_REQUIRED');assert.deepEqual(await businessSnapshot(pool),reserved);
     for(const lookAheadSeconds of [-1,3601,0.5,NaN])await assert.rejects(inspectPublicWorkWindow({pool,lookAheadSeconds}),/HORIZON_INVALID/);
    }finally{await pool.end();}
   });
  });
 }finally{await admin.query('DROP ROLE "'+role+'"');await admin.end();}
});
