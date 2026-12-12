// Fresh historical SQL fixture only. Deliberately leaves public lineage absent.
// Based on the public assembly fixture; no application source is overlaid.
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {root,legacy} from './agent-common-contract-fixtures.mjs';


import {createAgentAccountService} from '../../apps/api/src/agent-account-service.mjs';
import {PostgresAgentAccountRepository} from '../../apps/api/src/agent-account-repository.mjs';
import {PostgresAgentRuntimeRepository} from '../../apps/api/src/agent-runtime-repository.mjs';
import {PostgresAgentInteractionRepository} from '../../apps/api/src/agent-interaction-repository.mjs';
import {bootstrapAgentInteractions} from '../../apps/api/src/agent-interaction-bootstrap.mjs';
import {createBuiltinAgentPluginHost} from '../../apps/api/src/agent-plugin-catalog.mjs';
import {createAgentSecretVault} from '../../apps/api/src/agent-secret-vault.mjs';
import {PostgresAuthRepository} from '../../apps/api/src/auth-repository.mjs';
import {createAuthService} from '../../apps/api/src/auth-service.mjs';
import {createPracticeService} from '../../apps/api/src/practice/service.mjs';
import {PostgresPracticeRepository} from '../../apps/api/src/practice/repository.mjs';
import {createGuessBaikeService} from '../../apps/api/src/guess-baike-service.mjs';
import {PostgresGuessBaikeRepository} from '../../apps/api/src/guess-baike-repository.mjs';
export const protectedTables=['users','agent_accounts','agent_capability_grants','agent_channel_participants','agent_policy_profiles','agent_policy_profile_assignments','agent_behavior_profiles','agent_behavior_profile_assignments','agent_blog_automation_settings','agent_schedules','agent_budget_reservations','agent_provider_secrets','device_grants','access_tokens','user_avatars','agent_account_events','agent_blog_runs','agent_provider_calls','schema_migrations'];
export async function snapshot(pool,tables=protectedTables){const result={};for(const name of tables)result[name]=(await pool.query('SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,\'[]\')) h FROM public."'+name+'" t')).rows[0].h;return result;}
export async function seedUnadoptedLegacy169(pool){
 await legacy(pool,169);
 // The source processes are explicitly synthetic. Prepare the state normally
 // initialized by a running source API before the preservation baseline. An
 // existing customized row then proves target startup does not reseed it.
 const puzzles=createGuessBaikeService({repository:new PostgresGuessBaikeRepository(pool)});await puzzles.initializeBuiltIns();
 const puzzle=(await pool.query('SELECT id FROM guess_baike_puzzles ORDER BY id LIMIT 1')).rows[0];assert(puzzle);
 await pool.query("UPDATE guess_baike_puzzles SET title='Retained customized source puzzle',status='disabled' WHERE id=$1",[puzzle.id]);
 const puzzleRows=(await pool.query('SELECT count(*)::int n FROM guess_baike_puzzles')).rows[0].n;assert(puzzleRows>0);
 const owner=randomUUID(),other=randomUUID(),member=randomUUID();await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Assembly owner','admin'),($2,'Unrelated administrator','admin'),($3,'Existing member','user')",[owner,other,member]);
 const account=await createAgentAccountService({repository:new PostgresAgentAccountRepository(pool),authorizeOperator:async()=>true}).provision({userId:owner},{provisionKey:'assembly-'+randomUUID(),displayName:'Public assembly fixture',handle:'assembly-'+randomBytes(5).toString('hex'),badgeLabel:'AI 助手',operatorLabel:'Isolated acceptance',capabilities:['blog:auto-publish'],metadata:{}}),agent=account.agentUserId;
 const env={AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:agent,AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_SHARED_SESSIONS_ENABLED:'true',AGENT_CONVERSATION_SUMMARY_ENABLED:'true',AGENT_BANTER_ENABLED:'false',AGENT_SECRET_ENCRYPTION_KEY:randomBytes(32).toString('hex'),AGENT_BLOG_PUBLIC_RUNTIME_ENABLED:'true',AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID:agent,QQ_ADMIN_ENABLED:'false',PAPER_STUDY_ENABLED:'false',PAPER_STUDY_WORKER_ENABLED:'false',PAPER_STUDY_MODELS_ENABLED:'false',PAPER_STUDY_PUBLISH_ENABLED:'false',AGENT_PAPER_SEMANTIC_ENABLED:'false',AGENT_PAPER_RESEARCH_WORKER_ENABLED:'false'};
 const repo=new PostgresAgentInteractionRepository(pool),runtime=new PostgresAgentRuntimeRepository(pool);await bootstrapAgentInteractions({repository:repo,runtimeRepository:runtime,agentId:agent,pluginHost:createBuiltinAgentPluginHost({env}),unified:true});
 await pool.query("INSERT INTO agent_blog_automation_settings(agent_user_id,model,topic_scope,monthly_article_limit,interval_hours,updated_by_user_id)VALUES($1,'fixture-model','原有每日学习和公共研究计划完全保留',7,168,$2)",[agent,owner]);
 await pool.query("INSERT INTO agent_channel_participants(agent_user_id,channel,actor_ref,can_invoke,updated_by_user_id)VALUES($1,'web',$2,false,$3)",[agent,member,owner]);
 await pool.query("INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)VALUES($1,$2,'provider.text.generate',1,'{}','L1','active',$3,'Existing fixture provider authority') ON CONFLICT DO NOTHING",[randomUUID(),agent,owner]);
 const sealed=createAgentSecretVault({masterKey:env.AGENT_SECRET_ENCRYPTION_KEY}).encrypt(agent,'deepseek','synthetic-unused-'+randomBytes(20).toString('hex'));
 await pool.query('INSERT INTO agent_provider_secrets(agent_user_id,provider,ciphertext,nonce,auth_tag,key_fingerprint,key_last_four,updated_by_user_id)VALUES($1,\'deepseek\',$2,$3,$4,$5,$6,$7)',[agent,sealed.ciphertext,sealed.nonce,sealed.authTag,sealed.fingerprint,sealed.lastFour,owner]);
 const workflow={schemaVersion:'agent-workflow-v1',workflowKey:'fixture.assembly.retained',workflowVersion:1,inputSchema:'fixture-input-v1',outputSchema:'fixture-output-v1',requiredCapabilities:[],defaultBudget:{providerCalls:1,toolCalls:2,inputTokens:100,outputTokens:20,wallClockSeconds:60},stages:[{key:'record',kind:'deterministic',dependsOn:[],maxAttempts:1,timeoutSeconds:30,idempotencyMode:'key'}]};await runtime.registerWorkflow({actorUserId:owner,manifest:workflow,status:'draft'});await runtime.activateWorkflow(workflow.workflowKey,1);
 const run=await runtime.createRun({agentUserId:agent,workflowKey:workflow.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:'retained-'+randomUUID()});
 await pool.query("UPDATE agent_run_stages SET status='failed',finished_at=now(),error_code='FIXTURE_RETAINED_FAILURE' WHERE run_id=$1",[run.id]);await pool.query("UPDATE agent_runs SET status='failed',finished_at=now(),error_code='FIXTURE_RETAINED_FAILURE' WHERE id=$1",[run.id]);
 const stage=(await pool.query('SELECT id FROM agent_run_stages WHERE run_id=$1',[run.id])).rows[0].id,action=randomUUID();await pool.query("INSERT INTO agent_run_actions(id,run_id,stage_id,action_key,action_kind,capability_key,contract_version,risk_level,status,idempotency_key,request_json,request_sha256,policy_decision_json,finished_at)VALUES($1,$2,$3,'retained','provider','provider.text.generate',1,'L1','failed',$4,'{}',repeat('a',64),'{}',now())",[action,run.id,stage,'retained-'+randomUUID()]);
 await pool.query("INSERT INTO agent_budget_reservations(id,action_id,run_id,agent_user_id,provider,model_id,period_month,status,reserved_provider_calls,reserved_input_tokens,reserved_output_tokens,reserved_cost_microusd,actual_provider_calls,actual_input_tokens,actual_output_tokens,actual_cost_microusd,charged_provider_calls,charged_input_tokens,charged_output_tokens,charged_cost_microusd,settled_at)VALUES($1,$2,$3,$4,'deepseek','fixture-model',date_trunc('month',now())::date,'settled',1,100,20,1234,1,90,10,1000,1,100,20,1234,now())",[randomUUID(),action,run.id,agent]);
 await pool.query("INSERT INTO agent_schedules(id,agent_user_id,workflow_key,workflow_version,timezone,schedule_spec_json,enabled,next_fire_at,config_json,updated_by_user_id)VALUES($1,$2,$3,1,'Asia/Shanghai',$4,true,'2080-01-01T00:00:00Z',$5,$6)",[randomUUID(),agent,workflow.workflowKey,{kind:'daily',hour:8},{retained:'existing-plan',worker:{enabled:true}},owner]);
 const tokens={};for(const user of [owner,other,member]){const token=randomBytes(32).toString('base64url'),grant=randomUUID();await pool.query("INSERT INTO device_grants(id,user_id,device_label,client_kind,scopes,authenticated_at,expires_at)VALUES($1,$2,'Retained session','browser',ARRAY['profile:read'],now(),now()+interval '30 days')",[grant,user]);await pool.query("INSERT INTO access_tokens(id,token_hash,grant_id,expires_at)VALUES($1,$2,$3,now()+interval '30 days')",[randomUUID(),createHash('sha256').update(token).digest(),grant]);tokens[user]=token;}
 const before=await snapshot(pool);assert.equal((await pool.query("SELECT to_regclass('public.schema_stream_executions') IS NOT NULL AS present")).rows[0].present,false);
 const auth=createAuthService({repository:new PostgresAuthRepository(pool),otpHmacKey:randomBytes(32).toString('hex'),mailer:{send(){throw Error('MAIL_MUST_NOT_SEND');}}});
 // Real insights repository; question generation is an injected host concern.
 const practiceService=createPracticeService({repository:new PostgresPracticeRepository(pool),engine:{capabilities:()=>({topics:[],ready:false,code:'FIXTURE_GENERATION_NOT_USED',engineVersion:'fixture'}),generate(){throw Error('QUESTION_GENERATION_NOT_USED');}}});
 return {owner,other,member,agent,env,repo,run,tokens,auth,practiceService,sourceInitialization:{guessBaikePuzzles:puzzleRows,customizedPuzzleRetained:true,performedBeforePreservationBaseline:true}};
}
