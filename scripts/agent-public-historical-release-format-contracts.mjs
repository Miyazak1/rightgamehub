// Exact pure historical source formatters; generated command text is inert.
// This module imports no I/O, process runner, deployment or legacy host module.
export function formatUpdater(original,{base='sha256:8f72cb8afcbfe2fb33730c467668f007b6cdc23a8a1a3f9c70851155efcab1e2',operationPrefix='github-search-plan-format-operation-20261123-'}={}){
 let s=original;
 const once=(a,b)=>{if(s.split(a).length!==2)throw Error('UPDATER_ANCHOR_REQUIRED');s=s.replace(a,b);};
 once("import {Cutover,composeArgs,fingerprint,PAPER_KEYS}from'./agent-server-cutover.mjs';","import {Cutover,composeArgs,fingerprint,PAPER_KEYS}from'./agent-server-cutover.mjs';\nimport {verifyDeclaredRuntime}from'./github-search-runtime-verification.mjs';");
 once("const BASE='sha256:b67910da86d687e0485b14b583ce31ac814a89f9421069abe125ce36b69c7abe';","const BASE='"+base+"';");
 const start=s.indexOf(' function assertRecreated('),end=s.indexOf('\n async function backup(',start);
 if(start<0||end<0)throw Error('ASSERT_ANCHOR_REQUIRED');
 s=s.slice(0,start)+` function assertRecreated(role,selected,overlay){
  const c=inspect(role.container),model=JSON.parse(composed(role,overlay,['--profile','*','config','--format','json'])),service=model.services[role.compose.service],image=JSON.parse(docker(['image','inspect',selected]))[0],base=JSON.parse(docker(['image','inspect',role.image]))[0];
  if(!c.State.Running||c.Image!==selected||fingerprint({...c,Image:role.image})!==role.fingerprint||hash(composeArgs(c).args)!==hash([...role.compose.args,'-f',overlay]))fail('RECREATED_CONFIGURATION_MISMATCH');
  if(hash(image.Config)!==hash(base.Config))fail('IMAGE_RUNTIME_CONFIGURATION_CHANGED');
  const before=JSON.parse(composed(role,null,['--profile','*','config','--format','json'])).services[role.compose.service];
  if(Object.keys({...before,...service}).some(k=>k!=='image'&&hash(before[k]??null)!==hash(service[k]??null)))fail('NON_IMAGE_COMPOSE_CHANGE');
  reader.record=directory;reader.processEnv=processEnv;reader.captureRole(structuredClone(role),path.basename(overlay));verifyDeclaredRuntime(c,service,image);
 }
`+s.slice(end);
 once("compareModel(role);roles.push(role);","compareModel(role);reader.processEnv=processEnv;reader.captureRole(structuredClone(role),null);verifyDeclaredRuntime(c,JSON.parse(composed(role,null,['--profile','*','config','--format','json'])).services[role.compose.service],JSON.parse(docker(['image','inspect',role.image]))[0]);roles.push(role);");
 once("if(mode==='rollback'&&hash(roles.map(r=>r.comparableHash))!==hash(previous.roles.map(r=>r.comparableHash)))fail('ROLLBACK_CONFIG_DRIFT');","if(mode==='rollback'&&roles.some(r=>{const old=previous.roles.find(p=>p.container===r.container);return !old||fingerprint({...inspect(r.container),Image:old.image})!==old.fingerprint;}))fail('ROLLBACK_CONFIG_DRIFT');");
 once("bootstrap:async()=>{if(mode==='upgrade'){setPhase('register-additive-search-contract-and-workflow');docker(['exec',UPDATE_NAMES[0],'node','apps/api/src/agent-interaction-bootstrap-cli.mjs']);if(Number(q('api',ONLINE_SQL.registered))!==1)fail('SEARCH_WORKFLOW_NOT_REGISTERED');}},","bootstrap:async()=>{setPhase('verify-existing-search-workflow-no-registration');if(Number(q('api',ONLINE_SQL.registered))!==1)fail('SEARCH_WORKFLOW_NOT_REGISTERED');},");
 once("ROOT+'/github-search-operation-20261123-'","ROOT+'/"+operationPrefix+"'");
 once("recordArg?.startsWith(ROOT+'/github-search-operation-')","recordArg?.startsWith(ROOT+'/"+operationPrefix+"')");
 return s;
}
export const SERVER_BASE='sha256:7c617838dc3b53987886cf132344dc39b6ac4c69280486ab2107e67cd476797b';
export const LOCAL_BASE='sha256:59aa36815825b97d4acddc02b1dd29cb6d6fb3779aac8a5357cf9c626972ba63';
export function groupReadyUpdater(original){
 let s=original;const once=(a,b)=>{if(s.split(a).length!==2)throw Error('GROUP_UPDATER_ANCHOR_REQUIRED');s=s.replace(a,b);};
 s=s.replaceAll('MOOYU_QQ_AUTH_FIX_AUTH','MOOYU_QQ_GROUP_READY_AUTH').replaceAll('20261123','20261124').replaceAll('qq-auth-client','qq-group-ready').replaceAll('QQ_AUTH_CLIENT','QQ_GROUP_READY').replaceAll('QQ鉴权修复阶段','QQ群就绪修复阶段');
 once("STAGE=ROOT+'/github-search-release-20261124-r1'","STAGE=ROOT+'/github-search-release-20261124-recovery-r1'");
 once("BASE='sha256:efc4944ddc0ecdb477d539e8e36cad276aab6f9a7351e95b01c0a7688a1c8c1d'","BASE='"+SERVER_BASE+"'");
 once("proof.baseImage!==BASE","proof.serverBaseImage!==BASE||proof.baseImage!=='"+LOCAL_BASE+"'");
 once("const alias='mooyu-qq-auth-original:efc494-20261124'","const alias='mooyu-qq-group-original:7c6178-20261124'");
 once('let protectedBefore,domainBefore,files,selected,oldImage;','let protectedBefore,domainBefore,locksBefore,files,selected,oldImage;');
 once('started:c.State.StartedAt,fingerprint:','started:c.State.StartedAt,restarts:c.RestartCount,fingerprint:');
 once('function guards(){','function guards(){if(hash(oldLocks())!==hash(locksBefore))fail(\'OLD_LOCKED_RECORD_CHANGED\');');
 once('protectedBefore=protectedNow();domainBefore=history();','protectedBefore=protectedNow();domainBefore=history();locksBefore=oldLocks();');
 once('originalCompose:role.compose,protectedBefore,domainBefore,files','originalCompose:role.compose,protectedBefore,domainBefore,locksBefore,files');
 once("const q=(db,sql)=>reader.sql(state.databases[db],sql),history=()=>({domain:","const q=(db,sql)=>reader.sql(state.databases[db],sql),history=()=>({agentHistory:Object.fromEntries(['agent_runs','agent_run_stages','agent_interactions','agent_interaction_events','agent_runtime_outbox','agent_provider_calls'].map(t=>[t,q('api',`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY id)::text,'')) FROM ${t} t`)])),domain:");
 once("reader.captureRole({...role},null);verifyDeclaredRuntime(before,service,oldImage);","reader.captureRole({...role},null);verifyDeclaredRuntime(before,service,oldImage);if(mode==='rollback'&&core.fingerprint({...before,Image:BASE})!==previous.originalFingerprint)fail('ROLLBACK_CONFIGURATION_DRIFT');if(mode==='upgrade'&&docker(['exec',WORKER,'node','-e',\"const fs=require('fs'),c=require('crypto');console.log(c.createHash('sha256').update(fs.readFileSync('/app/apps/qq-channel/src/napcat-control.mjs')).digest('hex'));\"])!==proof.originalSourceSha256)fail('ORIGINAL_WORKER_SOURCE_CHANGED');");
 once("const gateway=inspect('mooyu-qq-napcat-1');","if(core.PAPER_KEYS.some(k=>env(before)[k]!=='false'))fail('WORKER_PAPER_FLAGS_CHANGED');const desktop=inspect('mooyu-desktop-business-test-business-api-1');if(!desktop.State.Running||env(desktop).DESKTOP_BUSINESS_TEST_PAPER_ENABLED!=='false')fail('DESKTOP_PAPER_ADMISSION_CHANGED');const gateway=inspect('mooyu-qq-napcat-1');");
 once("if(c.State.Running||c.HostConfig.RestartPolicy.Name!=='no')fail('PAPERS_MUST_REMAIN_CLOSED');","if(c.State.Running||c.HostConfig.RestartPolicy.Name!=='no'||core.PAPER_KEYS.some(k=>env(c)[k]!=='false'))fail('PAPERS_MUST_REMAIN_CLOSED');");
 once('function idle(){',String.raw`const oldLocks=()=>['agent-cutover-files-20261122-r1','agent-cutover-files-post-paper-20261122-r1','agent-cutover-files-post-paper-20261123-r2'].map(n=>{const p=ROOT+'/'+n;if(read(p+'/state.private.json').executionLocked!==true)fail('OLD_LOCK_CHANGED');return fs.readdirSync(p,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).map(f=>{if(!f.isFile()||f.isSymbolicLink())fail('OLD_RECORD_LAYOUT_CHANGED');return [f.name,sha(p+'/'+f.name),fs.statSync(p+'/'+f.name).mode&0o777];});});
  function idle(){const schedules=JSON.parse(q('api',"SELECT COALESCE(json_agg(json_build_object('protocol',config_json#>>'{worker,interactionProtocolVersion}','nextFire',next_fire_at)),'[]'::json) FROM agent_schedules WHERE agent_user_id='c98abda1-d115-4e05-9c2e-43f68119386a'"));if(schedules.length!==1||schedules[0].protocol!=='1')fail('SCHEDULE_PROTOCOL_CHANGED');prior.ensureUpdateWindow({interactions:0,runs:0,stages:Number(q('api',prior.ONLINE_SQL.stages)),blockingEvents:Number(q('api',prior.ONLINE_SQL.blockingEvents)),nextFire:schedules[0].nextFire});`);
 once("setPhase('backup-stopped-qq-worker-database');","setPhase('backup-stopped-qq-worker-database');");
 once("const input=fs.openSync(file,'r');try{docker(['exec','-i',d.container,'pg_restore','--file=/dev/null'],{stdio:[input,'pipe','pipe']});}finally{fs.closeSync(input);}","if(fs.statSync(file).size<4096)fail('QQ_BACKUP_TOO_SMALL');for(const args of [['--list'],['--file=/dev/null']]){const input=fs.openSync(file,'r');try{docker(['exec','-i',d.container,'pg_restore',...args],{stdio:[input,'pipe','pipe']});}finally{fs.closeSync(input);}}");
 const rollback=s.match(/fs\.writeFileSync\(record\+'\/rollback\.sh',[\s\S]*?\{flag:'wx',mode:0o700\}\);/)?.[0];if(!rollback)throw Error('ROLLBACK_ANCHOR_REQUIRED');
 once(rollback,"fs.writeFileSync(record+'/rollback.sh',groupRollbackCommand(process.execPath,tools,record),{flag:'wx',mode:0o700});");
 once("connected:d.runtime?.connected===true,phase:","connected:d.runtime?.connected===true,accountMatches:d.runtime?.accountMatches===true,groupReady:d.runtime?.groupReady===true,phase:");
 once("options:'-c default_transaction_read_only=on'","max:1,connectionTimeoutMillis:4000,options:'-c default_transaction_read_only=on -c statement_timeout=5000'");
 once("const login=JSON.parse(docker(['exec','gamehub-production-api-1','node','--input-type=module','-e',statusCode]));",String.raw`let login;for(let attempt=0;attempt<6;attempt++){try{login=JSON.parse(docker(['exec','gamehub-production-api-1','node','--input-type=module','-e',statusCode],{timeout:20000}));}catch{login={available:false,loggedIn:false,coreReady:false,accountMatches:false,groupReady:false,connected:false};}if(mode==='rollback'||login.available&&login.loggedIn&&login.coreReady&&login.accountMatches&&login.groupReady&&login.connected)break;if(attempt<5){console.log('等待群就绪确认：'+(attempt+1)+'/6');await new Promise(r=>setTimeout(r,5000));guards();}}`);
 once("const result={result:mode==='upgrade'", "if(mode==='upgrade'&&(!login.available||!login.loggedIn||!login.coreReady||!login.accountMatches||!login.groupReady||!login.connected))fail('QQ_GROUP_READINESS_NOT_CONFIRMED');guards();const result={result:mode==='upgrade'");
 once('rateLimitNotChanged:true,realQQAcceptanceRequired:true','rateLimitNotChanged:true,oldLocksUnchanged:true,oldTasksRetried:false,databaseMigrated:false,databaseRestored:false,loginRequested:false,groupJoinRequested:false,realQQAcceptanceRequired:true');
 s+=String.raw`
export function groupRollbackCommand(runtime,tools,record){
 if(!/^\/root\/mooyu-(?:qq-gateway|github-search)-runtime-20261124-[A-Za-z0-9]+\/node$/.test(runtime)||tools!=='/www/backup/gamehub/qq-group-ready-release-20261124-r1'||!/^\/www\/backup\/gamehub\/qq-group-ready-operation-20261124-[A-Za-z0-9]+$/.test(record))throw Error('AUDITED_ROLLBACK_PATH_REQUIRED');
 return '#!/bin/sh\nset -eu\nexec 9>/var/lock/mooyu-agent-plugin-release.lock\nflock -n 9\nexport MOOYU_QQ_GROUP_READY_AUTH=20261124\nexec '+"'"+runtime+"' '"+tools+"/update-qq-group-ready.mjs' rollback '"+record+"'\n";
}
`;
 if(s.includes('/agent-plugins-stage-20261122-r3/node'))throw Error('STALE_NODE_ENTRY');
 return s;
}
