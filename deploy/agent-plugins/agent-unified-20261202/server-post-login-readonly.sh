#!/usr/bin/env bash
set -euo pipefail
umask 077
shopt -s nullglob
reports=(/www/backup/gamehub/agent-unified-review-20261202-*/preparation-report.json)
if (( ${#reports[@]} != 1 )); then printf '%s\n' 'UNIQUE_REVIEW_DIRECTORY_REQUIRED'; exit 2; fi
report=${reports[0]}
runtime=$(awk -F '"' '$2=="nodeRuntime" {print $4; exit}' "$report")
node_hash=$(awk -F '"' '$2=="nodeSha256" {print $4; exit}' "$report")
[[ "$node_hash" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$node_hash" "$runtime" | sha256sum --check --status -
nice -n 10 "$runtime" --input-type=module - "$report" <<'UNIFIED_POST_UPGRADE_NODE'
// Acceptance after an authorized login. Never used by upgrade/rollback gates.
import compatFs from 'node:fs';import compatPath from 'node:path';import{createHash as compatHash}from'node:crypto';import{spawnSync as compatSpawn}from'node:child_process';
const compatSha=b=>compatHash('sha256').update(b).digest('hex');
const compatCanonical=v=>Array.isArray(v)?v.map(compatCanonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,compatCanonical(v[k])])):v;
const compatFail=code=>{throw Error(code);};
export function parseQQControlDump(text){
 const lines=text.replace(/\r\n/g,'\n').split('\n'),starts=lines.map((l,i)=>/^COPY mooyu_qq\.control_settings \(([^)]+)\) FROM stdin;$/.test(l)?i:-1).filter(i=>i>=0);
 if(starts.length!==1)compatFail('QQ_CONTROL_BACKUP_COPY_REQUIRED');
 const start=starts[0],keys=lines[start].match(/\(([^)]+)\)/)[1].split(',').map(s=>s.trim()),expected=['bootstrap_hash','channel_id','login_revision','policy','revision','updated_at'];
 if(keys.slice().sort().join(',')!==expected.join(','))compatFail('QQ_CONTROL_BACKUP_COLUMNS_CHANGED');
 const decode=value=>value==='\\N'?null:value.replace(/\\([0-7]{1,3}|[\\btnrfv])/g,(_,c)=>/^[0-7]+$/.test(c)?String.fromCharCode(parseInt(c,8)):({'\\':'\\',b:'\b',t:'\t',n:'\n',r:'\r',f:'\f',v:'\v'}[c]));
 const rows=[];let ended=false;
 for(const line of lines.slice(start+1)){if(line==='\\.'){ended=true;break;}if(!line)compatFail('QQ_CONTROL_BACKUP_ROW_INVALID');const values=line.split('\t');if(values.length!==keys.length)compatFail('QQ_CONTROL_BACKUP_ROW_INVALID');const row=Object.fromEntries(keys.map((k,i)=>[k,decode(values[i])]));for(const k of['revision','login_revision']){if(!/^[0-9]+$/.test(row[k]??''))compatFail('QQ_CONTROL_BACKUP_ROW_INVALID');row[k]=Number(row[k]);}try{row.policy=JSON.parse(row.policy);}catch{compatFail('QQ_CONTROL_BACKUP_POLICY_INVALID');}rows.push(row);}
 if(!ended||!rows.length||rows.length>100)compatFail('QQ_CONTROL_BACKUP_ROWS_REQUIRED');return rows;
}
export function compareQQControlAfterLogin(before,after){
 if(!Array.isArray(after)||before.length!==after.length)compatFail('QQ_POLICY_ROWS_CHANGED');
 const sort=rows=>rows.slice().sort((a,b)=>a.channel_id.localeCompare(b.channel_id)),old=sort(before),now=sort(after);let loginRevisionDelta=0;
 for(let i=0;i<old.length;i++){
  const a=old[i],b=now[i],keys=['bootstrap_hash','channel_id','login_revision','policy','revision','updated_at'];
  if(Object.keys(a).sort().join(',')!==keys.join(',')||Object.keys(b).sort().join(',')!==keys.join(','))compatFail('QQ_POLICY_COLUMNS_CHANGED');
  if(!Number.isSafeInteger(b.login_revision)||!Number.isSafeInteger(a.login_revision)||b.login_revision<a.login_revision)compatFail('QQ_LOGIN_REVISION_MOVED_BACKWARDS');
  const fixed=row=>Object.fromEntries(Object.entries(row).filter(([k])=>!['login_revision','updated_at'].includes(k)));
  if(JSON.stringify(compatCanonical(fixed(a)))!==JSON.stringify(compatCanonical(fixed(b))))compatFail('QQ_POLICY_OR_BUDGET_CHANGED');
  loginRevisionDelta+=b.login_revision-a.login_revision;
 }
 return{policyAndBudgetMatchBackup:true,policyRevisionUnchanged:true,channelRows:before.length,loginRevisionDelta,allowedMutableFields:['login_revision','updated_at']};
}
export function verifyPostLoginGuards(record,s,h){
 const load=file=>JSON.parse(compatFs.readFileSync(file)),tool=new h.Cutover(record);
 for(const[file,digest]of Object.entries(s.hostToolHashes))if(compatSha(compatFs.readFileSync(file))!==digest)compatFail('HOST_TOOL_CHANGED');
 if(compatSha(compatFs.readFileSync(s.manifestPath))!==s.manifestSha256)compatFail('RELEASE_MANIFEST_CHANGED');
 const manifest=load(s.manifestPath);h.assertSharedRelease(manifest);
 for(const[file,digest]of Object.entries(s.sourceFileHashes))if(compatSha(compatFs.readFileSync(file))!==digest)compatFail('ORIGINAL_COMPOSE_OR_SECRET_CHANGED');
 for(const lock of s.locks)if(compatSha(compatFs.readFileSync(lock.file))!==lock.sha256)compatFail('OLD_LOCK_CHANGED');
 for(const p of s.protectedRoles){const c=tool.inspect(p.container);if(c.Id!==p.id||c.State.StartedAt!==p.startedAt||c.State.Running!==p.running||h.fingerprint(c)!==p.fingerprint)compatFail('PROTECTED_SERVICE_CHANGED');}
 for(const r of s.roles)if(![r.fingerprint,...r.alternatives].includes(h.fingerprint(tool.inspect(r.container))))compatFail('SOURCE_CONTAINER_CHANGED');
 const migrations=tool.jsonSQL(s.spec.databases.api,'SELECT json_agg(json_build_array(version,checksum_sha256) ORDER BY version) FROM schema_migrations');if(JSON.stringify(migrations)!==JSON.stringify(manifest.migrations)||migrations.length!==169)compatFail('SCHEMA_169_REQUIRED');
 for(const[table,digest]of Object.entries(s.guards)){const actual=tool.sql(s.spec.databases.api,table==='schedules'?h.SCHEDULE_INVARIANT_SQL:`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`);if(actual!==digest)compatFail('PERMISSION_BUDGET_OR_SCHEDULE_CHANGED');}
 for(const[table,digest]of Object.entries(s.qqGuards))if(table!=='mooyu_qq.control_settings'&&tool.sql(s.spec.databases.qq,`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`)!==digest)compatFail('QQ_OTHER_SETTINGS_CHANGED');
 const pinned=load(compatPath.join(record,'backup-current.private.json')),directory=compatPath.resolve(pinned.directory);
 if(compatPath.dirname(directory)!==compatFs.realpathSync(record)||!/^backup-[A-Za-z0-9]{8}$/.test(compatPath.basename(directory))||compatFs.realpathSync(directory)!==directory)compatFail('PINNED_BACKUP_DIRECTORY_CHANGED');
 const file=compatPath.join(directory,'qq.dump'),st=compatFs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size!==pinned.files?.['qq.dump']?.bytes)compatFail('PINNED_QQ_BACKUP_CHANGED');
 const digest=compatHash('sha256'),fd=compatFs.openSync(file,'r'),buffer=Buffer.alloc(1048576);try{let n;while((n=compatFs.readSync(fd,buffer,0,buffer.length,null)))digest.update(buffer.subarray(0,n));}finally{compatFs.closeSync(fd);}if(digest.digest('hex')!==pinned.files['qq.dump'].sha256)compatFail('PINNED_QQ_BACKUP_CHANGED');
 const input=compatFs.openSync(file,'r');let restored;try{restored=compatSpawn('docker',['exec','-i',s.spec.databases.qq.container,'pg_restore','--data-only','--schema=mooyu_qq','--table=control_settings','--file=-'],{encoding:'utf8',stdio:[input,'pipe','pipe'],timeout:30000,maxBuffer:2097152});}finally{compatFs.closeSync(input);}if(restored.status!==0)compatFail('QQ_CONTROL_BACKUP_READ_FAILED');
 // pg_restore emits table COPY text here; nothing is sent to psql or restored.
 const before=parseQQControlDump(restored.stdout),after=tool.jsonSQL(s.spec.databases.qq,"SELECT COALESCE(json_agg(t ORDER BY channel_id),'[]'::json) FROM mooyu_qq.control_settings t"),control=compareQQControlAfterLogin(before,after);
 for(const[db,table,where,optional]of h.WINDOW_QUERIES){if(!tool.exists(s.spec.databases[db],table)){if(!optional)compatFail('REQUIRED_LEDGER_MISSING');continue;}const count=table==='agent_runtime_outbox'?h.assessEntryOutbox(tool.jsonSQL(s.spec.databases.api,h.ENTRY_OUTBOX_SQL)).blocking:Number(tool.sql(s.spec.databases[db],`SELECT count(*) FROM ${table} t WHERE ${where}`));if(count!==0)compatFail('ACTIVE_OR_UNCERTAIN_WORK');}
 console.log(JSON.stringify({section:'postLoginPreservation',...control,apiGrantsBudgetsAndSchedulesUnchanged:true,otherQQSettingsUnchanged:true,protectedContainersAndOldLocksUnchanged:true,blockingWork:0,originalPlanUnmodified:true,backupFreshnessRequired:false,backupUsedOnlyAsHistoricalEvidence:true}));
}

import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import{spawnSync}from'node:child_process';import{pathToFileURL}from'node:url';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex'),read=f=>JSON.parse(fs.readFileSync(f)),emit=v=>console.log(JSON.stringify(v));
const run=(cmd,args,{optional=false}={})=>{const r=spawnSync(cmd,args,{encoding:'utf8',timeout:20000,maxBuffer:8000000});if(r.status!==0){if(optional)return null;throw Error('READ_COMMAND_FAILED');}return r.stdout.trim();};
const inspect=name=>JSON.parse(run('docker',['inspect',name]))[0],env=c=>Object.fromEntries(c.Config.Env.map(v=>{const i=v.indexOf('=');return[v.slice(0,i),v.slice(i+1)];}));
const unit=name=>{const s=run('systemctl',['show',name,'-p','LoadState','-p','ActiveState','-p','SubState','-p','UnitFileState','-p','Result','-p','ExecMainStatus'],{optional:true});return s===null?{readFailed:true}:Object.fromEntries(s.split('\n').map(l=>{const i=l.indexOf('=');return[l.slice(0,i),l.slice(i+1)];}));};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const gatewayIdentity=c=>sha(JSON.stringify(canonical({id:c.Id,image:c.Image,config:c.Config,host:c.HostConfig,mounts:c.Mounts,networks:Object.entries(c.NetworkSettings.Networks??{}).map(([name,n])=>[name,(n.Aliases??[]).slice().sort()]).sort()})));
const probe=String.raw`
import fs from 'node:fs';import{randomUUID}from'node:crypto';import{qqSignature}from'/app/apps/api/src/qq-admin-protocol.mjs';
try{
 const secret=fs.readFileSync(process.env.QQ_ADMIN_SECRET_FILE,'utf8').trim(),agent=process.env.QQ_ADMIN_AGENT_USER_ID,time=String(Date.now()),id=randomUUID(),body=JSON.stringify({operation:'status',actorId:agent,agentUserId:agent,args:{}});
 const response=await fetch('http://127.0.0.1:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(secret,time,id,body)},body,signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw Error();const {data}=await response.json(),r=data.runtime??{};
 const keys=['snapshotVersion','available','loggedIn','coreReady','accountMatches','groupReady','connected','phase','observation','checkedAt','verifiedAt','restartRequired','qrAvailable'];
 console.log(JSON.stringify({runtime:Object.fromEntries(keys.filter(k=>r[k]!==undefined).map(k=>[k,r[k]])),botMatches:data.binding?.botId==='3922489710',groupMatches:data.settings?.groupId==='905757031',papersClosed:data.paperEnabled===false}));
}catch{console.log(JSON.stringify({readFailed:true,code:'QQ_CACHED_STATUS_UNAVAILABLE'}));process.exitCode=1;}`;
try{
 const preparation=read(process.argv[2]),record=path.join(preparation.reviewDirectory,'plan'),state=read(path.join(record,'state.private.json'));
 if(preparation.reviewDirectory!==path.dirname(process.argv[2])||!/^\/www\/backup\/gamehub\/agent-unified-20261202-r2-[A-Za-z0-9]{8}$/.test(preparation.releaseDirectory))throw Error('EXACT_REVIEW_REQUIRED');
 for(const[file,digest]of Object.entries(state.hostToolHashes))if(sha(fs.readFileSync(file))!==digest)throw Error('HOST_TOOL_CHANGED');
 const releaseHelpers=await import(pathToFileURL(path.join(preparation.releaseDirectory,'scripts/agent-shared-entry-release-plan.mjs')).href);
 const coreHelpers=await import(pathToFileURL(path.join(preparation.releaseDirectory,'scripts/agent-server-cutover.mjs')).href);
 const outboxHelpers=await import(pathToFileURL(path.join(preparation.releaseDirectory,'scripts/agent-production-entry-window.mjs')).href);
 const postLoginHelpers={...coreHelpers,...outboxHelpers,assertSharedRelease:releaseHelpers.assertSharedRelease};
 const preservationErrors=[];const checkPreserved=()=>{try{verifyPostLoginGuards(record,state,postLoginHelpers);}catch(error){const code=/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'PRESERVATION_READ_FAILED';preservationErrors.push(code);emit({section:'postLoginPreservation',passed:false,code});}};
 checkPreserved();
 const manifest=read(path.join(preparation.releaseDirectory,'release-manifest.json')),papers=['PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED','PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED'];
 const flags={};for(const[role,name]of Object.entries(state.spec.roles)){const c=inspect(name),e=env(c);flags[role]={imageMatches:c.Image===manifest.images[role==='executor'?'api':role].id,running:c.State.Running,health:c.State.Health?.Status??'none'};if(role==='api'||role==='executor')Object.assign(flags[role],{unified:e.AGENT_UNIFIED_ARCHITECTURE_MODE==='unified',shared:e.AGENT_SHARED_SESSIONS_ENABLED==='true',summary:e.AGENT_CONVERSATION_SUMMARY_ENABLED==='true',banterClosed:e.AGENT_BANTER_ENABLED==='false',papersClosed:papers.every(k=>e[k]==='false')});if(role==='qq')Object.assign(flags[role],{context:e.QQ_AGENT_CONTEXT_ENABLED==='true',sharedQuotes:e.QQ_AGENT_SHARED_QUOTES_ENABLED==='true',banterClosed:e.QQ_AGENT_BANTER_ENABLED==='false'});}
 emit({section:'imageAndFlags',roles:flags});
 const guardRoot='/www/backup/gamehub/qq-independent-guardian-20261124-r1';let guardian;
 try{const cfg=read(guardRoot+'/config.private.json'),caps=read(guardRoot+'/recovery-state.private.json'),native=inspect('mooyu-qq-napcat-1'),timer=unit('mooyu-qq-guardian.timer'),service=unit('mooyu-qq-guardian.service');guardian={enabled:cfg.enabled===true,gatewayIdentityMatches:gatewayIdentity(native)===cfg.identityHash&&native.Image===cfg.image,timerEnabled:timer.UnitFileState==='enabled',timerActive:timer.ActiveState==='active',serviceResult:service.Result??'unknown',serviceState:service.ActiveState??'unknown',serviceExitStatus:service.ExecMainStatus??'unknown',manualRequired:caps.manualRequired,attemptsLast24Hours:caps.attempts.filter(t=>Date.now()-t<86400000).length};}catch{guardian={readFailed:true};}emit({section:'recoveryGuardian',...guardian});
 const samples=[];for(let n=0;n<6;n++){
  if(n)await new Promise(resolve=>setTimeout(resolve,10000));
  const api=inspect(state.spec.roles.api),worker=inspect(state.spec.roles.qq);let s;try{s=JSON.parse(run('docker',['exec',state.spec.roles.qq,'node','--input-type=module','-e',probe]));}catch{s={readFailed:true};}
  const r=s.runtime??{},age=Date.now()-Date.parse(r.verifiedAt),checkedAge=Date.now()-Date.parse(r.checkedAt);
  const healthy=api.State.Running&&api.State.Health?.Status==='healthy'&&worker.State.Running&&worker.State.Health?.Status==='healthy'&&s.botMatches===true&&s.groupMatches===true&&s.papersClosed===true&&r.snapshotVersion===2&&r.available===true&&r.loggedIn===true&&r.coreReady===true&&r.accountMatches===true&&r.groupReady===true&&r.connected===true&&r.observation==='fresh'&&r.restartRequired===false&&age>=0&&age<=30000&&checkedAge>=0&&checkedAge<=30000;
  const row={section:'healthAndQQSample',sample:n+1,healthy:!!healthy,apiHealth:api.State.Health?.Status??'none',workerHealth:worker.State.Health?.Status??'none',...s};samples.push(row);emit(row);
 }
 checkPreserved();
 const flagsOK=Object.values(flags).every(f=>Object.entries(f).filter(([k])=>!['health'].includes(k)).every(([,v])=>v===true)),guardianOK=guardian.enabled&&guardian.gatewayIdentityMatches&&guardian.timerEnabled&&guardian.timerActive&&guardian.manualRequired===false&&guardian.serviceResult==='success'&&guardian.serviceExitStatus==='0';
 const healthy=samples.filter(s=>s.healthy).length,distinct=new Set(samples.filter(s=>s.healthy).map(s=>s.runtime.verifiedAt)).size;
 emit({preservationErrors,result:preservationErrors.length===0&&flagsOK&&guardianOK&&healthy===6&&distinct>=2?'UNIFIED_POST_LOGIN_POLICY_AND_CONNECTION_CHECKS_PASSED':'UNIFIED_POST_LOGIN_READONLY_REVIEW_REQUIRED',healthySamples:healthy,samples:6,distinctFreshSnapshots:distinct,realSendReceiveTested:false,liveFaultInjected:false,longTermStabilityProven:false,servicesRestartedByAudit:false,configurationWrittenByAudit:false,qrOrLoginRequested:false,messagesSent:false,oldTasksRetried:false,rawMessagesOrCredentialsPrinted:false});
}catch(error){emit({result:'UNIFIED_POST_LOGIN_READONLY_STOPPED',code:/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'READ_FAILED',servicesRestartedByAudit:false,configurationWrittenByAudit:false,qrOrLoginRequested:false,messagesSent:false,oldTasksRetried:false,rawMessagesOrCredentialsPrinted:false});process.exitCode=1;}
UNIFIED_POST_UPGRADE_NODE
