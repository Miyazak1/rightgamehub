// New isolated databases only. The private plan stays in the verifier output;
// no application credentials or raw memory values enter the public receipt.
import fs from 'node:fs';import {randomUUID,randomBytes,createHash} from 'node:crypto';import {createRequire} from 'node:module';import assert from 'node:assert/strict';import http from 'node:http';
import {admin,businessSnapshot} from './agent-common-contract-fixtures.mjs';import {setup,snapshot} from './agent-public-assembly-fixtures.mjs';
import {createRuntime} from '../../apps/api/src/runtime.mjs';
import {captureCommonRestoreSource,restoreCommonEvolutionIdentity,inspectCommonEvolution} from '../../apps/api/src/agent-common-schema-evolution.mjs';
import {proveAuthActivity} from './agent-public-auth-activity-proof.mjs';
const operation=process.env.PUBLIC_RESTORE_OPERATION,origin=process.env.PUBLIC_RESTORE_ORIGIN;
assert(['seed','validate'].includes(operation));assert(['stream90','legacy169'].includes(origin));
const {Pool}=createRequire('/app/apps/api/package.json')('pg'),file='/result/fixture.private.json';let pool,application;
const fullSnapshot=async()=>({...await businessSnapshot(pool),publicSchemaHistory:await snapshot(pool,['schema_stream_executions','schema_stream_observations'])});
function runtime(env){return createRuntime({env,database:{pool,ping:async()=>{await pool.query('SELECT 1');return true;},close(){}},loadTrustedRules:false,mailer:{sendVerificationCode(){throw Error('RESTORE_MAIL_NOT_AUTHORIZED');}}});}
function get(port,url,token){return new Promise((resolve,reject)=>{const r=http.get({host:'127.0.0.1',port,path:url,headers:token?{authorization:'Bearer '+token}:{},timeout:10000},response=>{let body='';response.on('data',b=>{body+=b;if(body.length>1024**2)r.destroy(Error('RESTORE_REPLY_LIMIT'));});response.on('end',()=>resolve({status:response.statusCode,body}));});r.on('error',reject);r.on('timeout',()=>r.destroy(Error('RESTORE_HTTP_TIMEOUT')));});}
try{
 if(operation==='seed'){
  assert(!fs.existsSync(file));const user='qa_restore_'+randomBytes(6).toString('hex'),database='qa_public_restore_'+randomBytes(8).toString('hex');
  // A restore must survive a different physical database identity. Without
  // this fresh, immediately removed database, two pristine test clusters can
  // assign the same database OID and accidentally hide an identity-binding bug.
  const historyDatabase='qa_prior_database_'+randomBytes(6).toString('hex');await admin.query('CREATE DATABASE "'+historyDatabase+'"');await admin.query('DROP DATABASE "'+historyDatabase+'"');
  await admin.query('CREATE ROLE "'+user+'" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');await admin.query('CREATE DATABASE "'+database+'" OWNER "'+user+'"');
  const url=new URL(process.env.QA_LEDGER_TEST_URL);url.username=user;url.pathname='/'+database;pool=new Pool({connectionString:url.href,max:4});const f=await setup(pool,origin);
  const env={...f.env,NODE_ENV:'test',DATABASE_URL:url.href,OTP_HMAC_KEY:randomBytes(32).toString('hex'),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',REDIS_URL:'redis://127.0.0.1:6379'};
  application=runtime(env);await application.app.ready();const worker=application.agentPublicComposition.createWorker();await worker.start();
  try{
   const accepted=await application.app.inject({method:'POST',url:'/v1/me/assistant/messages',headers:{authorization:'Bearer '+f.tokens[f.owner]},payload:{requestId:randomUUID(),conversationId:randomUUID(),message:'记忆 设置：我希望回答使用简短句子'}});
   assert.equal(accepted.statusCode,200);const id=accepted.json().data.interaction.id;let row;
   for(let i=0;i<100;i++){row=await f.repo.get(id);if(['completed','failed','needs-review'].includes(row.state))break;await new Promise(r=>setTimeout(r,100));}assert.equal(row.state,'completed');assert(row.result_json.memoryControl);
  }finally{await worker.close();}
  await application.app.close();application=null;
  const physicalDatabaseOid=(await pool.query('SELECT oid::text oid FROM pg_database WHERE datname=current_database()')).rows[0].oid;
  const restoreSource=await captureCommonRestoreSource({pool,root:'/app'});
  const plan={origin,user,database,physicalDatabaseOid,restoreSource,agent:f.agent,owner:f.owner,other:f.other,tokens:f.tokens,env,snapshot:await fullSnapshot()};
  fs.writeFileSync(file,JSON.stringify(plan,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({result:'PUBLIC_FULL_RESTORE_SOURCE_SEEDED',origin,ordinaryDatabaseOwner:true,publicTables:Object.keys(plan.snapshot).length-1,governedMemoryPresent:true,modelsInvoked:false,oldTasksRetried:false}));
 }else{
  const plan=JSON.parse(fs.readFileSync(file));assert.equal(plan.origin,origin);const url=new URL(plan.env.DATABASE_URL);url.password=process.env.PUBLIC_RESTORE_TARGET_AUTH??'';
  pool=new Pool({connectionString:url.href,max:4});
  const restoredDatabaseOid=(await pool.query('SELECT oid::text oid FROM pg_database WHERE datname=current_database()')).rows[0].oid;assert.notEqual(restoredDatabaseOid,plan.physicalDatabaseOid,'New target must exercise a changed physical database identity');
  const privileges=(await pool.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.deepEqual(Object.values(privileges),[false,false,false,false,false]);
  assert.deepEqual(await fullSnapshot(),plan.snapshot);
  await assert.rejects(inspectCommonEvolution({pool,root:'/app'}),/COMMON_(EVOLUTION_TRANSITIONS_INVALID|OBSERVATION_ANCHOR_MISMATCH)/);
  const archiveSha256=process.env.PUBLIC_RESTORE_ARCHIVE_SHA256;assert.match(archiveSha256??'',/^[a-f0-9]{64}$/);
  const rebound=await restoreCommonEvolutionIdentity({pool,root:'/app',source:plan.restoreSource,archiveSha256});assert.deepEqual(rebound.applied,[]);assert.equal(rebound.restoreIdentity.bindings,1);
  let expectedTarget=await fullSnapshot();for(const [table,value]of Object.entries(plan.snapshot))if(table!=='schema_stream_restore_bindings')assert.deepEqual(expectedTarget[table],value,table);
  assert.equal((await pool.query('SELECT count(*)::int n FROM schema_stream_restore_bindings')).rows[0].n,1);
  const cases=[];
  for(const mode of ['unified','guarded-compat']){
   const env={...plan.env,DATABASE_URL:url.href,AGENT_UNIFIED_ARCHITECTURE_MODE:mode,AGENT_SHARED_SESSIONS_ENABLED:String(mode==='unified'),AGENT_CONVERSATION_SUMMARY_ENABLED:String(mode==='unified'),AGENT_BANTER_ENABLED:'false'};
   application=runtime(env);await application.app.listen({host:'127.0.0.1',port:0});const port=application.app.server.address().port;
   assert.deepEqual(await fullSnapshot(),expectedTarget);
   const grantRows=async()=>(await pool.query('SELECT to_jsonb(t) AS row FROM device_grants t ORDER BY id')).rows.map(x=>x.row),beforeGrants=await grantRows(),tokenHashes=[plan.tokens[plan.owner],plan.tokens[plan.other]].map(t=>createHash('sha256').update(t).digest()),lookups=(await pool.query('SELECT grant_id,token_hash FROM access_tokens WHERE token_hash=ANY($1::bytea[])',[tokenHashes])).rows;
   assert.equal(lookups.length,2);assert.equal(new Set(lookups.map(r=>r.grant_id)).size,2);assert(lookups.every(r=>tokenHashes.some(h=>h.equals(r.token_hash))));const startedAt=Date.now();
   assert.equal((await get(port,'/health')).status,200);assert.equal((await get(port,'/v1/me/agent/memory/workspace?scope=operator',plan.tokens[plan.owner])).status,200);
   assert.equal((await get(port,'/v1/me/agent/memory/workspace?scope=operator')).status,401);
   assert([403,404].includes((await get(port,'/v1/admin/agents/'+plan.agent+'/runtime-runs',plan.tokens[plan.other])).status));
   const completedAt=Date.now();await application.app.close();application=null;const afterSnapshot=await fullSnapshot(),afterGrants=await grantRows();assert.deepEqual({...afterSnapshot,device_grants:expectedTarget.device_grants},expectedTarget);
   const authenticationActivity=proveAuthActivity({before:beforeGrants,after:afterGrants,grantIds:lookups.map(r=>r.grant_id),startedAt,completedAt});fs.writeFileSync('/result/'+mode+'-auth-activity.private.json',JSON.stringify({startedAt,completedAt,grantIds:lookups.map(r=>r.grant_id),authenticationActivity,beforeGrants,afterGrants}),{flag:'wx',mode:0o600});expectedTarget=afterSnapshot;
   cases.push({mode,realHttp:true,memoryReadable:true,ownerIsolation:true,originalAuthorityAndSchemaHistoryPreserved:true,authenticationActivity});
  }
  application=runtime({...plan.env,DATABASE_URL:url.href,AGENT_UNIFIED_ARCHITECTURE_MODE:'legacy',AGENT_SHARED_SESSIONS_ENABLED:'false',AGENT_CONVERSATION_SUMMARY_ENABLED:'false',AGENT_BANTER_ENABLED:'false'});
  await assert.rejects(application.app.ready(),e=>e.code==='AGENT_UNIFIED_GUARDED_FALLBACK_REQUIRED');await application.app.close();application=null;assert.deepEqual(await fullSnapshot(),expectedTarget);
  console.log(JSON.stringify({result:'PUBLIC_FULL_RESTORED_APPLICATION_ACCEPTED',origin,cases,ordinaryDatabaseRole:true,physicalDatabaseIdentityChanged:true,copiedLedgerRefusedBeforeExplicitAdoption:true,explicitRestoreBindingAppended:1,originalLineageAndAuthorityPreserved:true,onlyKnownLoginActivityMayChange:true,plainLegacyRefused:true,modelsInvoked:false,oldTasksRetried:false,onlineTouched:false}));
 }
}finally{await application?.app.close();await pool?.end();await admin.end();}
