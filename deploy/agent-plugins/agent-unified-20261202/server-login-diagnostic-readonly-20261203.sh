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
 const control=verifyQQControlBackup(record,s,tool);
 for(const[db,table,where,optional]of h.WINDOW_QUERIES){if(!tool.exists(s.spec.databases[db],table)){if(!optional)compatFail('REQUIRED_LEDGER_MISSING');continue;}const count=table==='agent_runtime_outbox'?h.assessEntryOutbox(tool.jsonSQL(s.spec.databases.api,h.ENTRY_OUTBOX_SQL)).blocking:Number(tool.sql(s.spec.databases[db],`SELECT count(*) FROM ${table} t WHERE ${where}`));if(count!==0)compatFail('ACTIVE_OR_UNCERTAIN_WORK');}
 console.log(JSON.stringify({section:'postLoginPreservation',...control,apiGrantsBudgetsAndSchedulesUnchanged:true,otherQQSettingsUnchanged:true,protectedContainersAndOldLocksUnchanged:true,blockingWork:0,originalPlanUnmodified:true,backupFreshnessRequired:false,backupUsedOnlyAsHistoricalEvidence:true}));
}
export function verifyQQControlBackup(record,s,tool){
 const pinned=JSON.parse(compatFs.readFileSync(compatPath.join(record,'backup-current.private.json'))),directory=compatPath.resolve(pinned.directory);
 if(compatPath.dirname(directory)!==compatFs.realpathSync(record)||!/^backup-[A-Za-z0-9]{8}$/.test(compatPath.basename(directory))||compatFs.realpathSync(directory)!==directory)compatFail('PINNED_BACKUP_DIRECTORY_CHANGED');
 const file=compatPath.join(directory,'qq.dump'),st=compatFs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size!==pinned.files?.['qq.dump']?.bytes)compatFail('PINNED_QQ_BACKUP_CHANGED');
 const digest=compatHash('sha256'),fd=compatFs.openSync(file,'r'),buffer=Buffer.alloc(1048576);try{let n;while((n=compatFs.readSync(fd,buffer,0,buffer.length,null)))digest.update(buffer.subarray(0,n));}finally{compatFs.closeSync(fd);}if(digest.digest('hex')!==pinned.files['qq.dump'].sha256)compatFail('PINNED_QQ_BACKUP_CHANGED');
 const input=compatFs.openSync(file,'r');let restored;try{restored=compatSpawn('docker',['exec','-i',s.spec.databases.qq.container,'pg_restore','--data-only','--schema=mooyu_qq','--table=control_settings','--file=-'],{encoding:'utf8',stdio:[input,'pipe','pipe'],timeout:30000,maxBuffer:2097152});}finally{compatFs.closeSync(input);}if(restored.status!==0)compatFail('QQ_CONTROL_BACKUP_READ_FAILED');
 // pg_restore emits table COPY text here; nothing is sent to psql or restored.
 const before=parseQQControlDump(restored.stdout),after=tool.jsonSQL(s.spec.databases.qq,"SELECT COALESCE(json_agg(t ORDER BY channel_id),'[]'::json) FROM mooyu_qq.control_settings t");return compareQQControlAfterLogin(before,after);
}

const NATIVE_PROBE="\nimport crypto from 'node:crypto';\nconst report={managementAuthRequests:0,qqLoginRequested:false,qrRequested:false,configurationWritten:false,servicesRestarted:false};\nconst token=process.env.QQ_NAPCAT_TOKEN??'';report._workerTokenHash=crypto.createHash('sha256').update(token).digest('hex');\nconst signal=AbortSignal.timeout(12000);\nfunction category(message){return new Map([['login rate limit','rate-limited'],['token is invalid','management-token-mismatch'],['Server token not initialized','management-token-not-initialized'],['Unauthorized','credential-rejected'],['Authorization Failed','credential-rejected'],['Token has been revoked','credential-revoked']]).get(message)??'other-error';}\nasync function post(endpoint,body,credential){\n const r=await fetch('http://napcat:6099/api'+endpoint,{method:'POST',redirect:'error',headers:{'content-type':'application/json',...(credential?{authorization:'Bearer '+credential}:{})},body:JSON.stringify(body),signal});\n const chunks=[];let n=0;for await(const c of r.body){n+=c.length;if(n>524288)throw Error('RESPONSE_TOO_LARGE');chunks.push(c);}\n const v=JSON.parse(Buffer.concat(chunks).toString('utf8'));\n return {value:v,summary:{httpStatus:r.status,apiCode:typeof v?.code==='number'?v.code:null,category:r.ok&&v?.code===0?'ok':category(v?.message)}};\n}\ntry{\n report.managementAuthRequests++;const auth=await post('/auth/login',{hash:crypto.createHash('sha256').update(token+'.napcat').digest('hex')});\n report.authentication={...auth.summary,requires2FA:auth.value?.data?.require2FA===true};\n const credential=auth.value?.data?.Credential;\n if(auth.summary.category==='ok'&&typeof credential==='string'&&credential.length>0&&credential.length<=8192){\n  const status=await post('/QQLogin/CheckLoginStatus',{},credential),s=status.value?.data;\n  report.nativeStatus={...status.summary,isLoginType:typeof s?.isLogin,isOfflineType:typeof s?.isOffline,coreReadyType:typeof s?.coreReady,reportedLogin:typeof s?.isLogin==='boolean'?s.isLogin:null,reportedOffline:typeof s?.isOffline==='boolean'?s.isOffline:null,coreReady:typeof s?.coreReady==='boolean'?s.coreReady:null,phase:['ready','offline','reconnecting','waiting_qrcode','generating_qrcode','qrcode_scanned','initializing','failed'].includes(s?.loginPhase)?s.loginPhase:'unknown',cachedQrPresent:typeof s?.qrcodeurl==='string'&&s.qrcodeurl.length>0,loginErrorPresent:typeof s?.loginError==='string'&&s.loginError.length>0,restartUninitialized:/重启功能未初始化/u.test(String(s?.loginError??'')),duplicateLogin:/无法重复登录|already.*log/iu.test(String(s?.loginError??''))};\n  const info=await post('/QQLogin/GetQQLoginInfo',{},credential),i=info.value?.data;\n  report.nativeAccount={...info.summary,online:typeof i?.online==='boolean'?i.online:null,expectedAccount:['string','number'].includes(typeof i?.uin)?String(i.uin)==='3922489710':null};\n }\n}catch(e){report.readError=signal.aborted?'DEADLINE_EXCEEDED':e?.message==='RESPONSE_TOO_LARGE'?'RESPONSE_TOO_LARGE':e?.name==='SyntaxError'?'INVALID_JSON':'TRANSPORT_OR_RESPONSE_FAILED';}\nconsole.log(JSON.stringify(report));",GATEWAY_PROBE="\nimport f from 'node:fs';import c from 'node:crypto';\nconst hash=s=>typeof s==='string'&&s.length?c.createHash('sha256').update(s).digest('hex'):null;\nconst out={_environmentTokenHash:hash(process.env.QQ_WEBUI_TOKEN)};\nfor(const file of ['/data/napcat/config/webui.json','/app/napcat/config/webui.json']){\n try{const s=f.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.size>1048576)continue;const v=JSON.parse(f.readFileSync(file,'utf8'));out.fileTokenPresent=typeof v.token==='string'&&v.token.length>0;out._fileTokenHash=hash(v.token);out.twoFactor=v.enable2FA===true;out.loginRate=Number.isSafeInteger(v.loginRate)?v.loginRate:null;break;}catch{}\n}console.log(JSON.stringify(out));";
function publicNativeReport(worker,gateway){
 const value=structuredClone(worker),key=value._workerTokenHash;delete value._workerTokenHash;
 return {...value,tokenComparison:{workerVsGatewayEnvironment:gateway._environmentTokenHash?key===gateway._environmentTokenHash:null,workerVsGatewayFile:gateway._fileTokenHash?key===gateway._fileTokenHash:null,gatewayFileTokenPresent:gateway.fileTokenPresent??null,twoFactor:gateway.twoFactor??null,loginRate:gateway.loginRate??null},rawErrorsTokensAndQrPrinted:false};
}

import fs from'node:fs';import path from'node:path';import crypto from'node:crypto';import{spawnSync}from'node:child_process';import{pathToFileURL}from'node:url';
const read=f=>JSON.parse(fs.readFileSync(f)),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),emit=(section,value)=>console.log(JSON.stringify({section,...value}));
const run=(cmd,args,optional=false)=>{const r=spawnSync(cmd,args,{encoding:'utf8',timeout:20000,maxBuffer:4000000});if(r.status!==0){if(optional)return null;throw Error('BOUNDED_READ_FAILED');}return r.stdout.trim();};
const code=e=>/^[A-Z][A-Z0-9_]{1,100}$/.test(e?.message??'')?e.message:'READ_FAILED';
try{
 const preparation=read(process.argv[2]),record=path.join(preparation.reviewDirectory,'plan'),state=read(path.join(record,'state.private.json'));
 if(preparation.reviewDirectory!==path.dirname(process.argv[2])||!/^\/www\/backup\/gamehub\/agent-unified-20261202-r2-[A-Za-z0-9]{8}$/.test(preparation.releaseDirectory))throw Error('EXACT_REVIEW_REQUIRED');
 for(const[file,digest]of Object.entries(state.hostToolHashes))if(sha(fs.readFileSync(file))!==digest)throw Error('HOST_TOOL_CHANGED');
 if(sha(fs.readFileSync(state.manifestPath))!==state.manifestSha256)throw Error('MANIFEST_CHANGED');
 const {Cutover,fingerprint,SCHEDULE_INVARIANT_SQL}=await import(pathToFileURL(path.join(preparation.releaseDirectory,'scripts/agent-server-cutover.mjs')).href),tool=new Cutover(record),at=new Date(state.createdAt).toISOString();
 emit('diagnosticScope',{at:new Date().toISOString(),planCreatedAt:at,servicesRestarted:false,qqLoginRequested:false,qrRequested:false});
 const drift=[];for(const[table,expected]of Object.entries(state.guards)){
  try{const actual=tool.sql(state.spec.databases.api,table==='schedules'?SCHEDULE_INVARIANT_SQL:"SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM "+table+' t'),changed=actual!==expected;if(changed)drift.push(table);emit('guardTable',{table,changed,category:['agent_budget_reservations','agent_provider_calls'].includes(table)?'usage-ledger':table==='schedules'?'schedule-invariant':'configuration-or-authority'});}catch(e){emit('guardTable',{table,readFailed:true,code:code(e)});}
 }
 for(const table of['agent_budget_reservations','agent_provider_calls']){
  const stamp=table==='agent_budget_reservations'?'reserved_at':'created_at';
  try{emit('ledgerSummary',{table,states:tool.jsonSQL(state.spec.databases.api,'SELECT COALESCE(json_agg(t),\'[]\'::json) FROM (SELECT status,count(*)::int AS count,count(*) FILTER(WHERE '+stamp+">='"+at+"'::timestamptz)::int AS newSincePlan,min("+stamp+') AS oldest,max('+stamp+') AS newest FROM '+table+' GROUP BY status ORDER BY status) t')});}catch(e){emit('ledgerSummary',{table,readFailed:true,code:code(e)});}
 }
 try{emit('newBudgetOrigins',{groups:tool.jsonSQL(state.spec.databases.api,"SELECT COALESCE(json_agg(t),'[]'::json) FROM (SELECT r.workflow_key,count(*)::int AS count,count(*) FILTER(WHERE r.created_at<'"+at+"'::timestamptz)::int AS runPredatesPlan,min(b.reserved_at) AS firstNewReservation,max(b.reserved_at) AS lastNewReservation FROM agent_budget_reservations b JOIN agent_runs r ON r.id=b.run_id WHERE b.reserved_at>='"+at+"'::timestamptz GROUP BY r.workflow_key ORDER BY r.workflow_key) t")});}catch(e){emit('newBudgetOrigins',{readFailed:true,code:code(e)});}
 try{emit('qqPolicyComparedToUpgradeBackup',verifyQQControlBackup(record,state,tool));}catch(e){emit('qqPolicyComparedToUpgradeBackup',{readFailed:true,code:code(e)});}
 try{emit('qqLoginEventMetadata',{events:tool.jsonSQL(state.spec.databases.qq,"SELECT COALESCE(json_agg(json_build_object('type',t.event_type,'at',t.created_at) ORDER BY t.id DESC),'[]'::json) FROM (SELECT id,event_type,created_at FROM mooyu_qq.events WHERE channel_id='3922489710:905757031' AND event_type LIKE 'admin-%' ORDER BY id DESC LIMIT 16) t"),versions:tool.jsonSQL(state.spec.databases.qq,"SELECT json_agg(json_build_object('revision',revision,'loginRevision',login_revision,'updatedAt',updated_at)) FROM mooyu_qq.control_settings WHERE channel_id='3922489710:905757031'")});}catch(e){emit('qqLoginEventMetadata',{readFailed:true,code:code(e)});}
 const inspect=name=>JSON.parse(run('docker',['inspect',name]))[0];
 const protectedChanges=[];for(const p of state.protectedRoles){try{const c=inspect(p.container);if(c.Id!==p.id||c.State.StartedAt!==p.startedAt||c.State.Running!==p.running||fingerprint(c)!==p.fingerprint)protectedChanges.push(p.container);}catch{protectedChanges.push(p.container);}}
 emit('protection',{protectedChanges,oldLocksUnchanged:state.locks.every(l=>sha(fs.readFileSync(l.file))===l.sha256)});
 for(const name of['mooyu-qq-napcat-1','mooyu-qq-worker-1']){
  const c=inspect(name);emit('qqContainer',{name,running:c.State.Running,startedAt:c.State.StartedAt,restarts:c.RestartCount,oomKilled:c.State.OOMKilled,health:c.State.Health?.Status??'none'});
  const r=spawnSync('docker',['logs','--timestamps','--since','24h','--tail','1500',name],{encoding:'utf8',timeout:20000,maxBuffer:4000000});const lines=(String(r.stdout??'')+'\n'+String(r.stderr??'')).split(/\r?\n/),markers={loginSuccess:/登录成功|LoginSuccess|login.success/i,qrScanned:/二维码已扫描|扫码成功|QRCode.*scan|qrcode_scanned/i,qrGenerated:/二维码已生成|二维码已过期|二维码过期|二维码生成|waiting_qrcode/i,kickedOffline:/KickedOffline|KickedOffLine|踢下线|账号状态变更为离线|IPC.*failed.dis.?connect/i,duplicateLogin:/无法重复登录|already.*log.?in/i,recoveryFailed:/重启功能未初始化|登录服务重启失败/,websocketError:/WebSocket.*(?:error|failed|timeout|closed)|WebSocket.*(?:失败|超时|关闭)/i};
  emit('redactedLogMarkers',{name,readFailed:r.status!==0,markers:Object.fromEntries(Object.entries(markers).map(([key,re])=>{const found=lines.filter(l=>re.test(l)),last=found.at(-1)?.match(/^\d{4}-\d\d-\d\dT[0-9:.]+Z/)?.[0]??null;return[key,{count:found.length,lastAt:last}];}))});
 }
 let gateway={};try{gateway=JSON.parse(run('docker',['exec','mooyu-qq-napcat-1','node','--input-type=module','-e',GATEWAY_PROBE]));}catch{}
 try{const native=JSON.parse(run('docker',['exec','mooyu-qq-worker-1','node','--input-type=module','-e',NATIVE_PROBE]));emit('nativeManagementRead',publicNativeReport(native,gateway));}catch(e){emit('nativeManagementRead',{readFailed:true,code:code(e),managementAuthRequestsAtMost:1,qqLoginRequested:false,qrRequested:false});}
 emit('diagnosticEnd',{changedGuardTables:drift,managementAuthRequestsAtMost:1,qqLoginRequested:false,qrRequested:false,messagesSent:false,modelsInvoked:false,configurationWritten:false,backupsRestored:false,servicesRestarted:false,oldTasksRetried:false,originalPlanUnmodified:true,rawLogsTokensQrAndMessagesPrinted:false});
}catch(e){emit('diagnosticStopped',{code:code(e),servicesRestarted:false,qqLoginRequested:false,qrRequested:false,oldTasksRetried:false,rawConfigurationPrinted:false});process.exitCode=1;}

UNIFIED_POST_UPGRADE_NODE
