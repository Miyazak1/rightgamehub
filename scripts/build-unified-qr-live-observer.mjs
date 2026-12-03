import fs from'node:fs';import path from'node:path';import{NATIVE_RECEPTION_PROBE}from'./qq-native-reception-readonly.mjs';
const root=path.resolve(import.meta.dirname,'..'),dir=path.join(root,'deploy/agent-plugins/agent-unified-20261202'),source=fs.readFileSync(path.join(dir,'server-post-upgrade-readonly.sh'),'utf8').replace(/\r\n/g,'\n'),marker="<<'UNIFIED_POST_UPGRADE_NODE'\n",header=source.slice(0,source.indexOf(marker)+marker.length);
if(!header.endsWith(marker))throw Error('REVIEW_HEADER_REQUIRED');
const native=String.raw`
import crypto from'node:crypto';import fs from'node:fs';
let managementAuthRequests=0;
const emit=value=>console.log(JSON.stringify(value)),phases=new Set(['ready','offline','reconnecting','waiting_qrcode','generating_qrcode','qrcode_scanned','initializing','failed']);
async function post(endpoint,body,credential){const r=await fetch('http://napcat:6099/api'+endpoint,{method:'POST',redirect:'error',headers:{'content-type':'application/json',...(credential?{authorization:'Bearer '+credential}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});const chunks=[];let size=0;for await(const c of r.body){size+=c.length;if(size>524288)throw Error('RESPONSE_TOO_LARGE');chunks.push(c);}const v=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!r.ok||v?.code!==0)throw Error(v?.message==='login rate limit'?'MANAGEMENT_RATE_LIMITED':'NATIVE_READ_UNAVAILABLE');return v.data;}
try{
 managementAuthRequests++;const auth=await post('/auth/login',{hash:crypto.createHash('sha256').update(process.env.QQ_NAPCAT_TOKEN+'.napcat').digest('hex')});if(auth?.require2FA||typeof auth?.Credential!=='string'||!auth.Credential||auth.Credential.length>8192)throw Error('MANAGEMENT_CREDENTIAL_UNAVAILABLE');
 const credential=auth.Credential,started=Date.now(),seen=new Set();let initialQR=null,lastShape=null,qrChanged=false,everLoggedIn=false,everCoreReady=false,accountMatches=null,stableSince=null,lastRow=null;
 emit({section:'scanObservationReady',instruction:'READY_FOR_ONE_FRESH_SCAN',windowSeconds:120,qrRequested:false,qqLoginRequested:false,managementAuthRequests});
 for(let sample=0;sample<40&&Date.now()-started<120000;sample++){
  if(sample)await new Promise(r=>setTimeout(r,3000));
  try{const s=await post('/QQLogin/CheckLoginStatus',{},credential),phase=phases.has(s?.loginPhase)?s.loginPhase:'unknown';seen.add(phase);const qr=typeof s?.qrcodeurl==='string'&&s.qrcodeurl?crypto.createHash('sha256').update(s.qrcodeurl).digest('hex'):null;if(initialQR===null&&qr)initialQR=qr;else if(qr&&qr!==initialQR)qrChanged=true;
   const loggedIn=s?.isLogin===true&&s?.isOffline!==true;if(!loggedIn)accountMatches=null;everLoggedIn||=loggedIn;everCoreReady||=s?.coreReady===true;
   if(loggedIn&&s.coreReady===true&&accountMatches===null){const info=await post('/QQLogin/GetQQLoginInfo',{},credential);accountMatches=String(info?.uin)==='3922489710';}
   const row={section:'nativeScanObservation',at:new Date().toISOString(),sample:sample+1,phase,loggedIn,coreReady:s?.coreReady===true,accountMatches,qrChangedDuringObservation:qrChanged,loginErrorPresent:typeof s?.loginError==='string'&&s.loginError.length>0};lastRow=row;
   const shape=JSON.stringify([phase,loggedIn,row.coreReady,accountMatches,qrChanged,row.loginErrorPresent]);if(shape!==lastShape||sample%5===0)emit(row);lastShape=shape;
   if(loggedIn&&row.coreReady&&accountMatches===true){stableSince??=Date.now();if(Date.now()-stableSince>=15000)break;}else stableSince=null;
  }catch(error){emit({section:'nativeScanObservation',sample:sample+1,readFailed:true,code:/^[A-Z_]+$/.test(error.message)?error.message:'READ_FAILED'});}
 }
 emit({section:'nativeScanObservationEnd',observedPhases:[...seen],nativeLoggedInSeen:everLoggedIn,nativeCoreReadySeen:everCoreReady,accountMatches,qrChangedDuringObservation:qrChanged,lastPhase:lastRow?.phase??'unknown',stableLoginConfirmed:stableSince!==null&&Date.now()-stableSince>=15000,managementAuthRequests,qqLoginRequested:false,qrRequested:false,servicesRestarted:false,configurationWritten:false});
}catch(error){emit({section:'nativeScanObservationStopped',code:/^[A-Z_]+$/.test(error.message)?error.message:'READ_FAILED',managementAuthRequests,qqLoginRequested:false,qrRequested:false,servicesRestarted:false,configurationWritten:false});process.exitCode=1;}`;
const cached=String.raw`
import fs from'node:fs';import{randomUUID}from'node:crypto';import{qqSignature}from'/app/apps/api/src/qq-admin-protocol.mjs';
try{const secret=fs.readFileSync(process.env.QQ_ADMIN_SECRET_FILE,'utf8').trim(),agent=process.env.QQ_ADMIN_AGENT_USER_ID,time=String(Date.now()),id=randomUUID(),body=JSON.stringify({operation:'status',actorId:agent,agentUserId:agent,args:{}});const r=await fetch('http://127.0.0.1:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(secret,time,id,body)},body,signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error();const{data}=await r.json(),s=data.runtime??{},keys=['available','loggedIn','coreReady','accountMatches','groupReady','connected','phase','observation','checkedAt','verifiedAt','restartRequired'];console.log(JSON.stringify({runtime:Object.fromEntries(keys.map(k=>[k,s[k]??null])),policyRevision:data.revision,loginRevision:data.loginRevision}));}catch{console.log(JSON.stringify({readFailed:true}));process.exitCode=1;}`;
const body=String.raw`
import fs from'node:fs';import path from'node:path';import crypto from'node:crypto';import{spawnSync}from'node:child_process';import{pathToFileURL}from'node:url';
const read=f=>JSON.parse(fs.readFileSync(f)),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),emit=(section,value)=>console.log(JSON.stringify({section,...value}));
const run=(args,optional=false)=>{const r=spawnSync('docker',args,{encoding:'utf8',timeout:20000,maxBuffer:2000000});if(r.status!==0){if(optional)return null;throw Error('BOUNDED_READ_FAILED');}return r.stdout.trim();};
try{
 const prep=read(process.argv[2]),record=path.join(prep.reviewDirectory,'plan'),state=read(path.join(record,'state.private.json'));
 if(prep.reviewDirectory!==path.dirname(process.argv[2])||!/^\/www\/backup\/gamehub\/agent-unified-20261202-r2-[A-Za-z0-9]{8}$/.test(prep.releaseDirectory))throw Error('EXACT_REVIEW_REQUIRED');
 for(const[file,hash]of Object.entries(state.hostToolHashes))if(sha(fs.readFileSync(file))!==hash)throw Error('HOST_TOOL_CHANGED');
 const {Cutover}=await import(pathToFileURL(path.join(prep.releaseDirectory,'scripts/agent-server-cutover.mjs')).href),tool=new Cutover(record);
 try{emit('qqPolicyPreservation',verifyQQControlBackup(record,state,tool));}catch(e){emit('qqPolicyPreservation',{readFailed:true,code:/^[A-Z_]+$/.test(e.message)?e.message:'READ_FAILED'});}
 try{
  const pinned=read(path.join(record,'backup-current.private.json')),backup=path.resolve(pinned.directory),file=path.join(backup,'api.dump');if(path.dirname(backup)!==fs.realpathSync(record)||!/^backup-[A-Za-z0-9]{8}$/.test(path.basename(backup))||fs.realpathSync(backup)!==backup)throw Error('BACKUP_DIRECTORY_CHANGED');const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size!==pinned.files['api.dump'].bytes)throw Error('API_BACKUP_CHANGED');
  const hash=crypto.createHash('sha256'),fd=fs.openSync(file,'r'),buffer=Buffer.alloc(1048576);try{let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,n));}finally{fs.closeSync(fd);}if(hash.digest('hex')!==pinned.files['api.dump'].sha256)throw Error('API_BACKUP_CHANGED');
  const input=fs.openSync(file,'r');let r;try{r=spawnSync('docker',['exec','-i',state.spec.databases.api.container,'pg_restore','--data-only','--schema=public','--table=agent_schedules','--file=-'],{encoding:'utf8',stdio:[input,'pipe','pipe'],timeout:30000,maxBuffer:2000000});}finally{fs.closeSync(input);}if(r.status!==0)throw Error('SCHEDULE_BACKUP_READ_FAILED');
  emit('scheduleConfigurationComparedToBackup',compareScheduleConfiguration(parseScheduleBackup(r.stdout),tool.jsonSQL(state.spec.databases.api,"SELECT COALESCE(json_agg(t ORDER BY id),'[]'::json) FROM agent_schedules t")));
 }catch(e){emit('scheduleConfigurationComparedToBackup',{readFailed:true,code:/^[A-Z_]+$/.test(e.message)?e.message:'READ_FAILED'});}
 const auditStart=new Date().toISOString();
 try{emit('nativeProcesses',JSON.parse(run(['exec','mooyu-qq-napcat-1','node','--input-type=module','-e',PROCESS_PROBE])));}catch{emit('nativeProcesses',{readFailed:true});}
 try{emit('workerBeforeScan',JSON.parse(run(['exec','mooyu-qq-worker-1','node','--input-type=module','-e',CACHED_PROBE])));}catch{emit('workerBeforeScan',{readFailed:true});}
 const watch=spawnSync('docker',['exec','mooyu-qq-worker-1','node','--input-type=module','-e',SCAN_PROBE],{stdio:'inherit',timeout:155000});
 emit('scanObservationProcess',{exitCode:watch.status,deadlineExceeded:watch.error?.code==='ETIMEDOUT'});
 try{emit('workerAfterScan',JSON.parse(run(['exec','mooyu-qq-worker-1','node','--input-type=module','-e',CACHED_PROBE])));}catch{emit('workerAfterScan',{readFailed:true});}
 emit('frontendQRRequestsDuringObservation',{events:tool.jsonSQL(state.spec.databases.qq,"SELECT COALESCE(json_agg(json_build_object('type',t.event_type,'at',t.created_at) ORDER BY t.id),'[]'::json) FROM mooyu_qq.events t WHERE channel_id='3922489710:905757031' AND event_type IN ('admin-qr-viewed','admin-qr-refresh-requested','admin-qr-refreshed') AND created_at>='"+auditStart+"'::timestamptz")});
 emit('liveObservationEnd',{managementAuthRequestsAtMost:1,qrRequestedByScript:false,qqLoginRequestedByScript:false,modelsInvoked:false,messagesSent:false,servicesRestarted:false,configurationWritten:false,backupsRestored:false,oldTasksRetried:false,rawQrCredentialsOrMessagesPrinted:false});
}catch(e){emit('liveObservationStopped',{code:/^[A-Z_]+$/.test(e.message)?e.message:'READ_FAILED',servicesRestarted:false,qrRequestedByScript:false,oldTasksRetried:false});process.exitCode=1;}
`;
const helpers=fs.readFileSync(path.join(root,'scripts/qq-post-login-readonly-guards.mjs'),'utf8')+'\n'+fs.readFileSync(path.join(root,'scripts/qq-login-live-observation-utils.mjs'),'utf8');
const constants='\nconst SCAN_PROBE='+JSON.stringify(native)+',CACHED_PROBE='+JSON.stringify(cached)+',PROCESS_PROBE='+JSON.stringify(NATIVE_RECEPTION_PROBE)+';\n';
const output=path.join(dir,'server-qr-live-observe-20261203.sh');fs.writeFileSync(output,header+helpers+constants+body+'\nUNIFIED_POST_UPGRADE_NODE\n');console.log(output);
