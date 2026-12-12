import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {createRequire} from 'node:module';
import {applyMigrations} from '../apps/api/src/migrations.mjs';
import {createAgentAccountService} from '../apps/api/src/agent-account-service.mjs';import {PostgresAgentAccountRepository} from '../apps/api/src/agent-account-repository.mjs';
import {PostgresAgentInteractionRepository} from '../apps/api/src/agent-interaction-repository.mjs';import {bootstrapAgentInteractions} from '../apps/api/src/agent-interaction-bootstrap.mjs';import {createAgentInteractionService} from '../apps/api/src/agent-interaction-service.mjs';
import {createAgentRuntimeServices} from '../apps/api/src/agent-runtime-services.mjs';import {createAgentInteractionWorker} from '../apps/api/src/agent-interaction-worker.mjs';
import {createUnifiedAgentArchitecture} from '../apps/api/src/agent-unified-architecture.mjs';import {validateConversationOutput,validateConversationAttempt} from '../apps/api/src/agent-interaction-conversation.mjs';
import {PostgresAgentProviderGatewayRepository} from '../apps/api/src/agent-provider-gateway-repository.mjs';import {createAgentSecretVault} from '../apps/api/src/agent-secret-vault.mjs';import {qqSignature} from '../apps/api/src/qq-admin-protocol.mjs';
import {sharedLabPreservationSnapshot} from './qq-shared-live-preservation.mjs';
const requireApi=createRequire(new URL('../apps/api/package.json',import.meta.url)),{Pool}=requireApi('pg'),Fastify=requireApi('fastify'),s=JSON.parse(fs.readFileSync('/config/api.private.json','utf8'));
if(s.schemaVersion!=='qq-shared-live-api-v1'||!/^qq_shared_live_[a-f0-9]{32}$/.test(s.labId)||new URL(s.databaseUrl).hostname!=='postgres'||s.callLimit!==16)throw Error('ISOLATED_SHARED_LAB_REQUIRED');
const currentCallLimit=()=>{let extension;try{extension=JSON.parse(fs.readFileSync('/config/shared-call-extension.private.json','utf8'));}catch(error){if(error.code==='ENOENT')return s.callLimit;throw Error('LOCAL_SHARED_CALL_EXTENSION_INVALID');}if(extension.schemaVersion!=='local-shared-call-extension-v1'||extension.labId!==s.labId||extension.baselineLimit!==16||extension.additionalCalls!==8||!Number.isFinite(Date.parse(extension.expiresAt))||Date.parse(extension.expiresAt)>Date.now()+7200000)throw Error('LOCAL_SHARED_CALL_EXTENSION_INVALID');return Date.now()<Date.parse(extension.expiresAt)?24:s.callLimit;};
const pool=new Pool({connectionString:s.databaseUrl,max:12,statement_timeout:10000}),root=path.resolve(import.meta.dirname,'..');let worker,app,stopping=false,policyReadAttempts=0;
const log=v=>console.log(JSON.stringify({at:new Date().toISOString(),...v}));
async function main(){
 await applyMigrations(pool,path.join(root,'apps/api/migrations'));
 const existing=(await pool.query('SELECT user_id,operator_user_id FROM agent_accounts WHERE provision_key=$1',[s.labId])).rows[0];let permit=null,agentId;
 if(existing){
  permit=JSON.parse(fs.readFileSync('/config/local-api-reload-permit.private.json','utf8'));
  if(permit.labId!==s.labId||existing.operator_user_id!==s.ownerId||Date.parse(permit.expiresAt)<=Date.now()||Date.parse(permit.expiresAt)>Date.now()+900000
   ||crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'apps/api/src/agent-conversation-projection-service.mjs'))).digest('hex')!==permit.projectionDigest)throw Error('LOCAL_IDLE_RESUME_PERMIT_REQUIRED');
  const active=(await pool.query("SELECT (SELECT count(*) FROM agent_interactions WHERE state IN('queued','running','waiting'))+(SELECT count(*) FROM agent_runs WHERE status IN('queued','running','waiting')) AS n")).rows[0].n;
  if(Number(active)!==0||JSON.stringify(await sharedLabPreservationSnapshot(pool))!==JSON.stringify(permit.baseline))throw Error('LOCAL_IDLE_RESUME_BASELINE_CHANGED_NO_RETRY');
  agentId=existing.user_id;
 }else{
 if((await pool.query('SELECT count(*)::int n FROM users')).rows[0].n!==0)throw Error('FRESH_SHARED_DATABASE_REQUIRED_NO_RETRY');
 await pool.query("INSERT INTO users(id,display_name,role,profile_handle) VALUES($1,'Shared acceptance operator','admin','shared-owner'),($2,'Shared participant A','user','shared-peer-a'),($3,'Shared participant B','user','shared-peer-b')",[s.ownerId,s.webA,s.webB]);
 const account=await createAgentAccountService({repository:new PostgresAgentAccountRepository(pool),authorizeOperator:async()=>true}).provision({userId:s.ownerId},{provisionKey:s.labId,displayName:'小墨鱼',handle:'shared-'+s.labId.slice(-12),badgeLabel:'AI 助手',operatorLabel:'Local acceptance',capabilities:['blog:auto-publish'],metadata:{localAcceptance:true}});agentId=account.agentUserId;
 await pool.query('INSERT INTO agent_blog_automation_settings(agent_user_id,enabled,model,topic_scope,updated_by_user_id)VALUES($1,false,$2,$3,$4)',[agentId,s.modelId,'本地共享话题验收；不创建计划',s.ownerId]);
 }
 const repository=new PostgresAgentInteractionRepository(pool),runtime=createAgentRuntimeServices({pool,env:{AGENT_SECRET_ENCRYPTION_KEY:s.masterKey},responseSchemas:{'agent.conversation.completion@1':validateConversationOutput,'agent.conversation.attempt@1':validateConversationAttempt}});
 if(!existing){await bootstrapAgentInteractions({repository,runtimeRepository:runtime.runtimeRepository,agentId});
 const governance=new PostgresAgentProviderGatewayRepository(pool),encrypted=createAgentSecretVault({masterKey:s.masterKey}).encrypt(agentId,'deepseek',s.modelKey);
 await pool.query("INSERT INTO agent_provider_secrets(agent_user_id,provider,ciphertext,nonce,auth_tag,key_fingerprint,key_last_four,updated_by_user_id)VALUES($1,'deepseek',$2,$3,$4,$5,$6,$7)",[agentId,encrypted.ciphertext,encrypted.nonce,encrypted.authTag,encrypted.fingerprint,encrypted.lastFour,s.ownerId]);
 await governance.registerModel({provider:'deepseek',modelId:s.modelId,catalogVersion:1,status:'active',taskClasses:['structured-generation'],supportsJsonSchema:true,maxInputTokens:60000,maxOutputTokens:7000,inputPriceMicrousdPerMillion:300000,outputPriceMicrousdPerMillion:1200000,config:{source:'isolated-shared-live-acceptance',checkedOn:'2026-12-01'}});
 }
 const control=async operation=>{if(operation==='policy')policyReadAttempts++;const body=JSON.stringify({operation,actorId:s.ownerId,agentUserId:agentId,args:{}}),time=String(Date.now()),id=crypto.randomUUID(),r=await fetch('http://worker:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(s.secret,time,id,body)},body,signal:AbortSignal.timeout(12000)}),v=await r.json();if(!r.ok){log({event:'local-policy-read-failed',code:v.error?.code??'QQ_CONTROL_UNAVAILABLE'});throw Object.assign(Error(),{code:v.error?.code??'QQ_CONTROL_UNAVAILABLE'});}return v.data;};
 const baseService=createAgentInteractionService({repository,agentId,readQQPolicy:async()=>{const v=await control('policy');return{agentId,botId:v.binding.botId,...v.settings};}});
 // Real acceptance exposes only the existing harmless own-task read tool.
 const service={...baseService,async tools(...args){const raw=await baseService.tools(...args);return{...raw,descriptions:raw.descriptions.filter(x=>x.name==='get_agent_work')};}};
 const counts=async()=>({providerCalls:(await pool.query('SELECT count(*)::int n FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[agentId])).rows[0].n,toolCalls:(await pool.query('SELECT count(*)::int n FROM agent_tool_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[agentId])).rows[0].n});
 const gateway={invoke:async args=>{if((await counts()).providerCalls>=currentCallLimit())throw Object.assign(Error(),{code:'LOCAL_LIVE_CALL_LIMIT'});return runtime.providerGateway.invoke(args);}};
 const assembly=createUnifiedAgentArchitecture({pool,repository,service,ports:{...runtime,providerGateway:gateway,conversationAttempts:true},practiceService:{},memoryControls:true,sharedSessionsEnabled:true,summariesEnabled:true});if(!existing)await assembly.registerCatalog(s.ownerId);
 if(permit&&JSON.stringify(await sharedLabPreservationSnapshot(pool))!==JSON.stringify(permit.baseline))throw Error('LOCAL_RESUME_CHANGED_EXISTING_RECORDS');
 worker=createAgentInteractionWorker({repository,service,conversation:assembly.conversation,agentId,log});
 app=Fastify({logger:false});const auth=async req=>{const pair=[[s.browserToken,s.ownerId,'admin'],[s.webAToken,s.webA,'user'],[s.webBToken,s.webB,'user']].find(x=>req.headers.authorization==='Bearer '+x[0]);if(!pair)throw Object.assign(Error(),{statusCode:401});req.actor={userId:pair[1],profile:{role:pair[2]}};};
 assembly.registerCompatibilityRoutes(app,{requireAuth:auth,channelSecret:s.secret});
 app.get('/lab/state',{preHandler:auth},async()=>({labId:s.labId,agentId,ownerId:s.ownerId,marker:s.marker,paperEnabled:false,capabilities:await assembly.guardedInteractions.capabilities(),provider:{calls:(await counts()).providerCalls,limit:currentCallLimit()},toolCalls:(await counts()).toolCalls,policyReadAttempts,interactions:(await pool.query('SELECT id,channel,kind,state,error_code,created_at,run_id FROM agent_interactions WHERE agent_user_id=$1 ORDER BY created_at',[agentId])).rows}));
 await app.listen({host:'0.0.0.0',port:3090});log({event:'local-shared-api-ready',agentId,paperEnabled:false});
 while(!stopping){await worker.tick('message');await new Promise(r=>setTimeout(r,500));}
}
const stop=()=>{stopping=true;worker?.stop();};process.once('SIGINT',stop);process.once('SIGTERM',stop);
main().catch(e=>{log({event:'local-shared-api-failed',code:/^[A-Z0-9_]{1,100}$/.test(e.code??e.message??'')?e.code??e.message:'LOCAL_SHARED_FAILED'});process.exitCode=1;}).finally(async()=>{await app?.close();await pool.end();});
