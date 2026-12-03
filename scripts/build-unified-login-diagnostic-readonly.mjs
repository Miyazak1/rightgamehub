import fs from'node:fs';import path from'node:path';import{NATIVE_MANAGEMENT_PROBE,GATEWAY_TOKEN_PROBE,publicNativeReport}from'./qq-native-management-readonly.mjs';
const root=path.resolve(import.meta.dirname,'..'),dir=path.join(root,'deploy/agent-plugins/agent-unified-20261202'),original=fs.readFileSync(path.join(dir,'server-post-upgrade-readonly.sh'),'utf8').replace(/\r\n/g,'\n'),marker="<<'UNIFIED_POST_UPGRADE_NODE'\n",header=original.slice(0,original.indexOf(marker)+marker.length);
if(!header.endsWith(marker))throw Error('EXISTING_REVIEW_HEADER_REQUIRED');
const body=String.raw`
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
`;
const helper=fs.readFileSync(path.join(root,'scripts/qq-post-login-readonly-guards.mjs'),'utf8');
const constants='\nconst NATIVE_PROBE='+JSON.stringify(NATIVE_MANAGEMENT_PROBE)+',GATEWAY_PROBE='+JSON.stringify(GATEWAY_TOKEN_PROBE)+';\n'+publicNativeReport.toString()+'\n';
const output=path.join(dir,'server-login-diagnostic-readonly-20261203.sh');fs.writeFileSync(output,header+helper+constants+body+'\nUNIFIED_POST_UPGRADE_NODE\n');console.log(output);
