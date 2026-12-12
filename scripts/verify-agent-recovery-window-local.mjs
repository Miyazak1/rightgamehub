// Real SQL syntax/semantics against a new disposable, network-none fixture.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {docker,inspect,sqlJSON,wait,fileHash} from './agent-recovery-drill-common.mjs';
import {outboxBlockerSQL,diagnosticShell} from './agent-recovery-window-readonly.mjs';
import {ENTRY_OUTBOX_SQL,assessEntryOutbox} from './agent-production-entry-window.mjs';
const out=path.resolve(process.argv[2]??'');
if(!/^E:\\CodexData\\(?:temp|build\\Right)\\/i.test(out)||fs.existsSync(out))throw Error('NEW_LOCAL_OUTPUT_REQUIRED');
fs.mkdirSync(out,{recursive:true});
const id=crypto.randomBytes(8).toString('hex'),name='agent-window-diagnostic-'+id,
 image='sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe';
const cid=docker(['run','-d','--rm','--pull','never','--name',name,'--label','codex.window-diagnostic='+id,
 '--network','none','--memory','512m','--restart','no','--tmpfs','/var/lib/postgresql/data:rw,size=256m',
 '-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=fixture',image]);
try {
 let ready=false;for(let i=0;i<60;i++){try{docker(['exec',cid,'pg_isready','-h','127.0.0.1','-U','postgres','-d','fixture']);ready=true;break;}catch{await wait(1000);}}
 if(!ready)throw Error('FIXTURE_NOT_READY');
 docker(['exec',cid,'psql','-X','-v','ON_ERROR_STOP=1','-U','postgres','-d','fixture','-c',`
CREATE TABLE agent_runs(id text,status text,workflow_key text,workflow_version int,finished_at timestamptz);
CREATE TABLE agent_run_stages(id text,run_id text,stage_key text,status text,finished_at timestamptz,lease_until timestamptz,lease_token text,leased_by text,attempt_started_at timestamptz);
CREATE TABLE agent_runtime_outbox(id text,aggregate_type text,event_type text,status text,attempts int,delivered_at timestamptz,lease_until timestamptz,lease_token text,aggregate_id text,payload_json jsonb,created_at timestamptz);
INSERT INTO agent_runs VALUES ('done','succeeded','agent.conversation.turn',4,now()),('active','running','agent.conversation.turn',4,NULL),('v5','succeeded','agent.conversation.turn',5,now()),('attempted','succeeded','agent.conversation.turn',4,now());
INSERT INTO agent_run_stages SELECT id,id,'respond',status,finished_at,NULL,NULL,NULL,NULL FROM agent_runs;
UPDATE agent_run_stages SET status=CASE WHEN id='active' THEN 'running' ELSE 'succeeded' END,lease_token=CASE WHEN id='active' THEN 'synthetic-lease' END;
INSERT INTO agent_runtime_outbox SELECT id,'stage','stage.available','pending',CASE WHEN id='attempted' THEN 1 ELSE 0 END,NULL,NULL,NULL,id,jsonb_build_object('runId',id,'stageId',id,'stageKey','respond'),now() FROM agent_runs;
`]);
 const db={container:cid,user:'postgres',database:'fixture'},before=inspect(cid),
 proof=assessEntryOutbox(sqlJSON(db,ENTRY_OUTBOX_SQL)),groups=sqlJSON(db,outboxBlockerSQL(ENTRY_OUTBOX_SQL));
 if(proof.total!==4||proof.retained!==1||proof.blocking!==3||groups.length!==3||groups.reduce((n,g)=>n+g.count,0)!==3||!groups.some(g=>g.workflow_version===5)||!groups.some(g=>g.attempts===1)||!groups.some(g=>g.stage_lease_present===true))throw Error('EXACT_OUTBOX_CLASSIFICATION_FAILED');
 const after=inspect(cid);if(after.Id!==before.Id||after.State.StartedAt!==before.State.StartedAt)throw Error('FIXTURE_SOURCE_CHANGED');
 const shell=diagnosticShell(),body=shell.split("<<'QQ_WINDOW_DIAGNOSTIC_READONLY'\n")[1]?.split('\nQQ_WINDOW_DIAGNOSTIC_READONLY')[0];
 if(!body)throw Error('GENERATED_BODY_REQUIRED');
 const {spawnSync}=await import('node:child_process');
 const syntax=spawnSync(process.execPath,['--input-type=module','--check'],{input:body,encoding:'utf8'});
 if(syntax.status!==0)throw Error('GENERATED_NODE_SYNTAX_INVALID');
 const result={result:'QQ_WINDOW_DIAGNOSTIC_LOCAL_ACCEPTED',capturedAt:new Date().toISOString(),realPostgresSQL:true,
 total:4,retained:1,blocking:3,blockingGroups:3,terminalV5StillBlocked:true,attemptedEventsStillBlocked:true,
 activeLeaseVisible:true,generatedNodeSyntaxPassed:true,productionConnected:false,gateChanged:false,liveFaultInjected:false,
 existingServicesRestarted:false,modelsInvoked:false,oldTasksRetried:false,
 sourceSha256:Object.fromEntries(['scripts/agent-recovery-window-readonly.mjs','scripts/verify-agent-recovery-window-local.mjs','scripts/agent-production-entry-window.mjs'].map(f=>[f,fileHash(new URL('../'+f,import.meta.url))]))};
 fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
}finally{if(inspect(cid).Config.Labels?.['codex.window-diagnostic']!==id)throw Error('FIXTURE_OWNER_CHANGED');docker(['stop','--time','20',cid]);}
