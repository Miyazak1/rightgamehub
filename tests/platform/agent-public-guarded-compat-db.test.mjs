import test from 'node:test';import assert from 'node:assert/strict';import {randomBytes,randomUUID} from 'node:crypto';import {createRequire} from 'node:module';import {spawn} from 'node:child_process';
import {admin,root,fixture,businessSnapshot} from './agent-common-contract-fixtures.mjs';
import {setup,snapshot} from './agent-public-assembly-fixtures.mjs';
import {createRuntime} from '../../apps/api/src/runtime.mjs';
const checks=[];
test('complete application guarded fallback keeps governed memory and rejects a plain legacy downgrade',{timeout:600000},async()=>{
 const role='qa_guarded_'+randomBytes(8).toString('hex');await admin.query('CREATE ROLE "'+role+'" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 try{for(const origin of ['stream90','legacy169'])await fixture(async administrative=>{
  const name=(await administrative.query('SELECT current_database() name')).rows[0].name;await administrative.query('ALTER DATABASE "'+name+'" OWNER TO "'+role+'"');
  const {Pool}=createRequire('/app/apps/api/package.json')('pg'),url=new URL(process.env.QA_LEDGER_TEST_URL);url.username=role;url.pathname='/'+name;const pool=new Pool({connectionString:url.href,max:4});
  let app,fetches=0;const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{fetches++;throw Error('GUARDED_REAL_PROVIDER_NOT_AUTHORIZED');};
  try{
   const f=await setup(pool,origin),protectedBefore=await snapshot(pool),common={...f.env,NODE_ENV:'test',DATABASE_URL:url.href,OTP_HMAC_KEY:randomBytes(32).toString('hex'),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',REDIS_URL:'redis://127.0.0.1:6379'};
   const fullSnapshot=async()=>({...await businessSnapshot(pool),publicSchemaHistory:await snapshot(pool,['schema_stream_executions','schema_stream_observations'])});
   const runtime=env=>createRuntime({env,database:{pool,ping:async()=>{await pool.query('SELECT 1');return true;},close(){}},loadTrustedRules:false,mailer:{sendVerificationCode(){throw Error('MAIL_NOT_AUTHORIZED');}}});
   app=runtime(common);await app.app.ready();const worker=app.agentPublicComposition.createWorker();await worker.start();
   try{
    const accepted=await app.app.inject({method:'POST',url:'/v1/me/assistant/messages',headers:{authorization:'Bearer '+f.tokens[f.owner]},payload:{requestId:randomUUID(),conversationId:randomUUID(),message:'记忆 设置：我希望回答使用简短句子'}});
    assert.equal(accepted.statusCode,200,accepted.body);const id=accepted.json().data.interaction.id;let row;
    for(let i=0;i<100;i++){row=await f.repo.get(id);if(['completed','failed','needs-review'].includes(row.state))break;await new Promise(r=>setTimeout(r,100));}
    assert.equal(row.state,'completed',row.error_code);assert(row.result_json.memoryControl);checks.push({case:origin+'-governed-memory-created-through-full-root-new-command-only'});
   }finally{await worker.close();}
   await app.app.close();app=null;assert.deepEqual(await snapshot(pool),protectedBefore);
   assert((await pool.query('SELECT count(*)::int n FROM agent_memory_entries WHERE agent_user_id=$1',[f.agent])).rows[0].n>0);
   const allBefore=await fullSnapshot(),guarded={...common,AGENT_UNIFIED_ARCHITECTURE_MODE:'guarded-compat',AGENT_SHARED_SESSIONS_ENABLED:'false',AGENT_CONVERSATION_SUMMARY_ENABLED:'false',AGENT_BANTER_ENABLED:'false'};
   app=runtime(guarded);await app.app.ready();assert.equal((await app.agentPublicComposition.assertReady()).architecture,'guarded-compat');
   const request=actor=>app.app.inject({method:'GET',url:'/v1/me/agent/memory/workspace?scope=operator',headers:{authorization:'Bearer '+f.tokens[actor]}});
   const own=await request(f.owner);assert.equal(own.statusCode,200,own.body);
   assert.equal((await app.app.inject('/v1/me/agent/memory/workspace?scope=operator')).statusCode,401);
   const base='/v1/admin/agents/'+f.agent;
   for(const actor of [f.other,f.member]){const denied=await app.app.inject({method:'GET',url:base+'/runtime-runs',headers:{authorization:'Bearer '+f.tokens[actor]}});assert([403,404].includes(denied.statusCode),denied.body);}
   assert.deepEqual(await fullSnapshot(),allBefore);await app.app.close();app=null;assert.deepEqual(await fullSnapshot(),allBefore);
   checks.push({case:origin+'-full-root-guarded-ready-authenticated-memory-read-isolation-and-close-preserve-all-public-rows'});
   // The actual default consumer entry must start and stop on the same database
   // without a provider invocation or a fresh authority/bootstrap operation.
   const child=spawn(process.execPath,['--import','./tests/platform/agent-public-network-deny.mjs','--experimental-loader','./tests/platform/agent-public-import-audit.mjs','apps/api/src/agent-interaction-worker-cli.mjs'],{cwd:root,env:{...process.env,...guarded},stdio:['ignore','pipe','pipe']});
   let stdout='',stderr='',exit;child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);const done=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal}))),startedAt=Date.now();
   try{
    let receipt;for(let i=0;i<150;i++){const line=stdout.split('\n').find(l=>l.startsWith('{"service":"agent-interactions","event":"consumer-started"'));if(line){receipt=JSON.parse(line);break;}if(child.exitCode!==null)break;await new Promise(r=>setTimeout(r,100));}
    assert(receipt,'Fresh guarded consumer startup receipt required');assert.equal(receipt.pid,child.pid);assert(Date.parse(receipt.at)>=startedAt);assert.equal(receipt.oldTasksRetried,false);
    child.kill('SIGTERM');exit=await Promise.race([done,new Promise(r=>setTimeout(()=>r(null),15000))]);assert.deepEqual(exit,{code:0,signal:null});
    const network=stderr.split('\n').find(l=>l.startsWith('{"service":"isolated-network"'));assert(network);assert.equal(JSON.parse(network).fetchAttempts,0);
   }finally{if(!exit){child.kill('SIGTERM');const stopped=await Promise.race([done,new Promise(r=>setTimeout(()=>r(null),3000))]);if(!stopped){child.kill('SIGKILL');await done;}}for(const line of stderr.split('\n').filter(l=>l.startsWith('PUBLIC_IMPORT_AUDIT ')))console.error(line);}
   assert.deepEqual(await fullSnapshot(),allBefore);checks.push({case:origin+'-actual-default-guarded-consumer-cli-starts-and-drains-without-replaying-history'});
   app=runtime({...guarded,AGENT_UNIFIED_ARCHITECTURE_MODE:'legacy'});await assert.rejects(app.app.ready(),e=>e.code==='AGENT_UNIFIED_GUARDED_FALLBACK_REQUIRED');await app.app.close();app=null;
   assert.deepEqual(await fullSnapshot(),allBefore);assert.deepEqual(await snapshot(pool),protectedBefore);assert.equal(fetches,0);
   checks.push({case:origin+'-plain-legacy-mode-refuses-governed-memory-with-no-state-or-authority-change'});
  }finally{await app?.app.close();globalThis.fetch=originalFetch;await pool.end();}
 });console.log(JSON.stringify({result:'PUBLIC_FULL_ROOT_GUARDED_COMPAT_ACCEPTED',checks,modelsInvoked:false,oldTasksRetried:false,onlineTouched:false,readyToDeploy:false}));}
 finally{await admin.query('DROP ROLE "'+role+'"');await admin.end();}
});
