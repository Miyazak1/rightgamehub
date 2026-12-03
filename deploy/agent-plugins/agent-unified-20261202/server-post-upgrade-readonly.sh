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
 const {check}=await import(pathToFileURL(path.join(preparation.releaseDirectory,'scripts/agent-shared-entry-release-plan.mjs')).href);
 check(record,{backupRequired:false});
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
 check(record,{backupRequired:false});
 const flagsOK=Object.values(flags).every(f=>Object.entries(f).filter(([k])=>!['health'].includes(k)).every(([,v])=>v===true)),guardianOK=guardian.enabled&&guardian.gatewayIdentityMatches&&guardian.timerEnabled&&guardian.timerActive&&guardian.manualRequired===false&&guardian.serviceResult==='success'&&guardian.serviceExitStatus==='0';
 const healthy=samples.filter(s=>s.healthy).length,distinct=new Set(samples.filter(s=>s.healthy).map(s=>s.runtime.verifiedAt)).size;
 emit({result:flagsOK&&guardianOK&&healthy===6&&distinct>=2?'UNIFIED_POST_UPGRADE_STATIC_AND_CONNECTION_CHECKS_PASSED':'UNIFIED_POST_UPGRADE_READONLY_REVIEW_REQUIRED',healthySamples:healthy,samples:6,distinctFreshSnapshots:distinct,realSendReceiveTested:false,liveFaultInjected:false,longTermStabilityProven:false,servicesRestartedByAudit:false,configurationWrittenByAudit:false,qrOrLoginRequested:false,messagesSent:false,oldTasksRetried:false,rawMessagesOrCredentialsPrinted:false});
}catch(error){emit({result:'UNIFIED_POST_UPGRADE_READONLY_STOPPED',code:/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'READ_FAILED',servicesRestartedByAudit:false,configurationWrittenByAudit:false,qrOrLoginRequested:false,messagesSent:false,oldTasksRetried:false,rawMessagesOrCredentialsPrinted:false});process.exitCode=1;}
UNIFIED_POST_UPGRADE_NODE
