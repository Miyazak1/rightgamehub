// Network-none fixture only. SQL mutations below are rollback-only test cases.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {docker,inspect,sqlJSON,wait,fileHash} from './agent-recovery-drill-common.mjs';
import {ENTRY_OUTBOX_SQL} from './agent-production-entry-window.mjs';
import {WORK_QUERY_MANIFEST_SHA256,completedWorkQueryWindowSQL} from './agent-recovery-terminal-work-policy.mjs';
const out=path.resolve(process.argv[2]??'');
if(!/^E:\\CodexData\\(?:temp|build\\Right)\\/i.test(out)||fs.existsSync(out))throw Error('NEW_LOCAL_OUTPUT_REQUIRED');fs.mkdirSync(out,{recursive:true});
const owner=crypto.randomBytes(8).toString('hex'),name='agent-terminal-work-fixture-'+owner;
const cid=docker(['run','-d','--rm','--pull','never','--name',name,'--label','codex.terminal-work='+owner,'--network','none','--memory','512m','--restart','no','--tmpfs','/var/lib/postgresql/data:rw,size=256m','-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=fixture','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe']);
try {
 let ready=false;for(let i=0;i<60;i++){try{docker(['exec',cid,'pg_isready','-h','127.0.0.1','-U','postgres','-d','fixture']);ready=true;break;}catch{await wait(1000);}}if(!ready)throw Error('FIXTURE_NOT_READY');
 const mutate=q=>docker(['exec',cid,'psql','-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-U','postgres','-d','fixture','-c',q]);
 mutate(`
CREATE TABLE agent_runs(id text,agent_user_id text,status text,workflow_key text,workflow_version int,manifest_sha256 text,finished_at timestamptz,output_type text,output_id text,input_json jsonb,config_snapshot jsonb);
CREATE TABLE agent_run_stages(id text,run_id text,stage_key text,kind text,status text,max_attempts int,attempt int,finished_at timestamptz,lease_until timestamptz,lease_token text,leased_by text,attempt_started_at timestamptz);
CREATE TABLE agent_runtime_outbox(aggregate_type text,event_type text,status text,attempts int,delivered_at timestamptz,lease_until timestamptz,lease_token text,aggregate_id text,payload_json jsonb);
CREATE TABLE agent_workflow_definitions(workflow_key text,workflow_version int,manifest_sha256 text);
CREATE TABLE agent_run_actions(id text,run_id text,stage_id text,action_key text,action_kind text,capability_key text,contract_version int,risk_level text,status text,finished_at timestamptz,response_sha256 text,response_ref_json jsonb);
CREATE TABLE agent_tool_calls(id text,action_id text,tool_key text,contract_version int,status text,finished_at timestamptz,acknowledged_at timestamptz,receipt_id text,usage_json jsonb,response_sha256 text,response_ref_json jsonb);
CREATE TABLE agent_tool_artifacts(id text,action_id text,tool_call_id text,content_json jsonb,content_sha256 text);
CREATE TABLE agent_tool_contracts(tool_key text,contract_version int,effect_class text,execution_class text,risk_level text);
INSERT INTO agent_runs VALUES('run','agent','succeeded','interaction.get-agent-work',1,'${WORK_QUERY_MANIFEST_SHA256}',now()-interval '1 second','agent.interaction.tool','artifact','{"schemaVersion":"interaction-tool-input-v1","name":"get_agent_work"}','{}');
INSERT INTO agent_run_stages VALUES('stage','run','execute','tool','succeeded',1,1,now()-interval '2 seconds',NULL,NULL,NULL,NULL);
INSERT INTO agent_runtime_outbox VALUES('stage','stage.available','pending',0,NULL,NULL,NULL,'stage','{"runId":"run","stageId":"stage","stageKey":"execute"}');
INSERT INTO agent_workflow_definitions VALUES('interaction.get-agent-work',1,'${WORK_QUERY_MANIFEST_SHA256}');
INSERT INTO agent_run_actions VALUES('action','run','stage','invoke','tool','interaction.get-agent-work',1,'L1','succeeded',now()-interval '3 seconds','same-digest','{"artifactId":"artifact"}');
INSERT INTO agent_tool_calls VALUES('call','action','interaction.get-agent-work',1,'succeeded',now()-interval '3 seconds',now()-interval '4 seconds','interaction-tool:run','{"toolCalls":1}','same-digest','{"artifactId":"artifact"}');
INSERT INTO agent_tool_artifacts VALUES('artifact','action','call','{"name":"get_agent_work"}','same-digest');
INSERT INTO agent_tool_contracts VALUES('interaction.get-agent-work',1,'read-only','in-process','L1');
`);
 const db={container:cid,user:'postgres',database:'fixture'},q=completedWorkQueryWindowSQL(ENTRY_OUTBOX_SQL),
 initial=sqlJSON(db,ENTRY_OUTBOX_SQL),positive=sqlJSON(db,q);
 if(initial.total!==1||initial.retained!==0||positive.retained!==1||positive.completedReadOnlyWorkRetained!==1||positive.legacyRetained!==0)throw Error('POSITIVE_TERMINAL_WORK_PROOF_FAILED');
 const negative=[
  "UPDATE agent_runs SET status='running'", "UPDATE agent_runs SET status='failed'", "UPDATE agent_runs SET finished_at=NULL", "UPDATE agent_runs SET finished_at=now()+interval '1 day'",
  "UPDATE agent_runs SET workflow_version=2", "UPDATE agent_runs SET workflow_key='interaction.github-write-article'", "UPDATE agent_runs SET manifest_sha256='wrong'", "UPDATE agent_runs SET output_id='other'", "UPDATE agent_runs SET input_json='{}'",
  "UPDATE agent_runs SET config_snapshot='{\"parentRunId\":\"missing\"}'", "DELETE FROM agent_workflow_definitions",
  "UPDATE agent_run_stages SET status='running'", "UPDATE agent_run_stages SET finished_at=NULL", "UPDATE agent_run_stages SET lease_token='synthetic-active'", "UPDATE agent_run_stages SET leased_by='synthetic-owner'", "UPDATE agent_run_stages SET attempt_started_at=now()", "UPDATE agent_run_stages SET attempt=2", "UPDATE agent_run_stages SET kind='provider'", "UPDATE agent_run_stages SET stage_key='other'",
  "UPDATE agent_runtime_outbox SET attempts=1", "UPDATE agent_runtime_outbox SET lease_until=now()", "UPDATE agent_runtime_outbox SET lease_token='synthetic-active'", "UPDATE agent_runtime_outbox SET delivered_at=now()", "UPDATE agent_runtime_outbox SET payload_json='{}'",
  "UPDATE agent_run_actions SET status='uncertain'", "UPDATE agent_run_actions SET response_sha256='wrong'", "INSERT INTO agent_run_actions SELECT * FROM agent_run_actions", "DELETE FROM agent_tool_artifacts",
  "UPDATE agent_tool_calls SET status='uncertain'", "UPDATE agent_tool_calls SET receipt_id='wrong'", "UPDATE agent_tool_calls SET usage_json='{\"toolCalls\":2}'", "UPDATE agent_tool_calls SET response_ref_json='{}'",
  "UPDATE agent_tool_artifacts SET content_json='{\"name\":\"other\"}'", "UPDATE agent_tool_contracts SET effect_class='idempotent-write'"
 ];
 for(let i=0;i<negative.length;i++){const proof=JSON.parse(mutate('BEGIN;'+negative[i]+';'+q+';ROLLBACK;'));if(proof.retained!==0)throw Error('NEGATIVE_TERMINAL_WORK_CASE_ACCEPTED_'+i);}
 const parent="UPDATE agent_runs SET config_snapshot='{\"parentRunId\":\"parent\"}'; INSERT INTO agent_runs(id,agent_user_id,status,finished_at) VALUES('parent','agent','succeeded',now()-interval '1 second')";
 const parentProof=JSON.parse(mutate('BEGIN;'+parent+';'+q+';ROLLBACK;'));if(parentProof.retained!==1)throw Error('COMPLETED_PARENT_REJECTED');
 const activeParent=JSON.parse(mutate('BEGIN;'+parent+";UPDATE agent_runs SET status='running' WHERE id='parent';"+q+';ROLLBACK;'));if(activeParent.retained!==0)throw Error('ACTIVE_PARENT_ACCEPTED');
 const after=sqlJSON(db,ENTRY_OUTBOX_SQL);if(JSON.stringify(after)!==JSON.stringify(initial))throw Error('EVENT_ROWS_MODIFIED_BY_READ');
 const r={result:'QQ_TERMINAL_WORK_WINDOW_POLICY_LOCAL_ACCEPTED',capturedAt:new Date().toISOString(),manifestSha256:WORK_QUERY_MANIFEST_SHA256,
  exactReadOnlyWorkflowOnly:true,legacyPolicyUnchanged:true,positiveCases:2,negativeCases:negative.length+1,realPostgres:true,oldEventStillPending:true,
  sourceRowsUnchangedAfterReads:true,productionConnected:false,modelsInvoked:false,liveFaultInjected:false,existingServicesRestarted:false,oldTasksRetried:false,
  sourceSha256:Object.fromEntries(['scripts/agent-recovery-terminal-work-policy.mjs','scripts/agent-recovery-drill-common.mjs','scripts/agent-qq-transport-drill.mjs','scripts/package-agent-recovery-drills-local.mjs'].map(f=>[f,fileHash(new URL('../'+f,import.meta.url))]))};
 fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(r,null,2)+'\n');console.log(JSON.stringify(r));
}finally{if(inspect(cid).Config.Labels?.['codex.terminal-work']!==owner)throw Error('FIXTURE_OWNER_CHANGED');docker(['stop','--time','20',cid]);}
