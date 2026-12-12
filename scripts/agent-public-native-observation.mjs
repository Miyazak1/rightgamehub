// Explicit read-only audit of a retained native process-mode operation.
// Historical tools are retained as references and are never imported/executed.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {PublicNativeModeReviewReader} from './agent-public-native-mode-reader.mjs';
import {gatewayComparable,assertGatewayPorts,assertGatewayUlimits} from './agent-public-native-gateway-contract.mjs';
import {composeArgs} from './agent-public-historical-compose-context-contracts.mjs';
import {assertReadOnlyDocker,isOutsidePaperWorker} from './agent-public-historical-review-safety-contracts.mjs';
import {reviewComposeEnvironment} from './agent-public-release-review.mjs';
export const processProbeCode=String.raw`
const fs=require('fs'),rows=[];
for(const pid of fs.readdirSync('/proc').filter(p=>/^\d+$/.test(p))){
 if(pid===String(process.pid))continue;
 try{const status=fs.readFileSync('/proc/'+pid+'/status','utf8'),uid=Number(status.match(/^Uid:\s+(\d+)/m)?.[1]);if(uid!==process.getuid())continue;
 const comm=fs.readFileSync('/proc/'+pid+'/comm','utf8').trim();let node=comm==='node';try{node=node||/\/node(?: \(deleted\))?$/.test(fs.readlinkSync('/proc/'+pid+'/exe'));}catch{}
 if(!node)continue;let worker=null;try{worker=fs.readFileSync('/proc/'+pid+'/environ','utf8').split('\0').includes('NAPCAT_WORKER_PROCESS=1');}catch{}
 rows.push({pid:Number(pid),ppid:Number(status.match(/^PPid:\s+(\d+)/m)?.[1]),worker});
 }catch{}
}
console.log(JSON.stringify({count:rows.length,parentChildPair:rows.some(r=>rows.some(p=>p.pid===r.ppid)),processes:rows}));`;
export const nativeLoginReadProbe=String.raw`import fs from 'node:fs';import {NapCatControl} from '/app/apps/qq-channel/src/napcat-control.mjs';const expected=JSON.parse(fs.readFileSync(0,'utf8'));if(!/^[0-9]{5,20}$/.test(expected.account??''))throw Error('EXPLICIT_EXPECTED_ACCOUNT_REQUIRED');const c=new NapCatControl({token:process.env.QQ_NAPCAT_TOKEN,accessToken:'diagnostic-unused'});try{const s=await c.post('/QQLogin/CheckLoginStatus'),i=await c.post('/QQLogin/GetQQLoginInfo');let q;try{q=new URL(s.qrcodeurl);}catch{}console.log(JSON.stringify({readFailed:false,loggedIn:s.isLogin===true,coreReady:s.coreReady===true,coreOnline:i.online===true,expectedAccount:String(i.uin)===expected.account,phase:['waiting_qrcode','generating_qrcode','qrcode_scanned','initializing','ready','offline','failed','reconnecting'].includes(s.loginPhase)?s.loginPhase:'unknown',qrAvailable:!!q&&q.protocol==='https:'&&(q.hostname==='qq.com'||q.hostname.endsWith('.qq.com'))&&!q.username&&!q.password&&q.href.length<=4096,restartCallbackUninitialized:String(s.loginError??'').includes('重启功能未初始化')}));}catch{console.log(JSON.stringify({readFailed:true}));}`;
const fail=code=>{throw Error(code);},canon=v=>Array.isArray(v)?v.map(canon):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])])):v;
export const retainedModeHash=v=>crypto.createHash('sha256').update(JSON.stringify(canon(v))).digest('hex');
const sha=file=>{const fd=fs.openSync(file,'r'),b=Buffer.alloc(1048576),h=crypto.createHash('sha256');try{let n;while((n=fs.readSync(fd,b,0,b.length,null)))h.update(b.subarray(0,n));}finally{fs.closeSync(fd);}return h.digest('hex');};
const json=file=>{const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||(s.mode&0o022))fail('PRIVATE_RETAINED_RECORD_REQUIRED');return JSON.parse(fs.readFileSync(file,'utf8'));};
const safe=e=>/^[A-Z][A-Z0-9_]{0,99}$/.test(e?.message??'')?e.message:'READ_FAILED';
export function assertNativeObservationCommand(args){
 if(JSON.stringify(args)===JSON.stringify(['exec','mooyu-qq-napcat-1','node','-e',processProbeCode]))return;
 if(JSON.stringify(args)===JSON.stringify(['exec','-i','mooyu-qq-worker-1','node','--input-type=module','-e',nativeLoginReadProbe]))return;
 assertReadOnlyDocker(args);
}
export async function readOnlyModeVerification({root='/www/backup/gamehub',expectedAccount,emit=console.log}={}){
 const errors=[],name='mooyu-qq-napcat-1';let verification=null;
 const run=(args,options={})=>{assertNativeObservationCommand(args);const r=spawnSync('docker',args,{encoding:'utf8',timeout:45000,maxBuffer:32*1024*1024,windowsHide:true,...options});if(r.status!==0||r.error||r.signal)fail('READONLY_DOCKER_READ_FAILED');return r.stdout.trim();},inspect=n=>{const rows=JSON.parse(run(['inspect',n]));if(!Array.isArray(rows)||rows.length!==1)fail('SINGLE_CONTAINER_REQUIRED');return rows[0];};
 try{
  if(typeof expectedAccount!=='string'||!/^\d{5,20}$/.test(expectedAccount))fail('EXPLICIT_EXPECTED_ACCOUNT_REQUIRED');if(typeof root!=='string'||!path.isAbsolute(root)||path.resolve(root)!==root||fs.realpathSync(root)!==root)fail('EXACT_RECORD_ROOT_REQUIRED');
  const c=inspect(name),files=c.Config.Labels['com.docker.compose.project.config_files'].split(','),last=files.findLast(p=>p.startsWith(root+'/qq-gateway-mode-20261124-')&&p.endsWith('/mode.json'));if(!last)fail('MODE_OPERATION_NOT_FOUND');
  const record=path.dirname(last);if(fs.realpathSync(record)!==record)fail('PRIVATE_RETAINED_RECORD_REQUIRED');const state=json(record+'/state.private.json'),failure=json(record+'/failure.private.json');
  const rollback=record+'/rollback.sh',rs=fs.lstatSync(rollback);if(!rs.isFile()||rs.isSymbolicLink()||(rs.mode&0o022))fail('PRIVATE_RETAINED_RECORD_REQUIRED');const prefix=root+'/qq-gateway-mode-tools-20261124-',tools=fs.readFileSync(rollback,'utf8').split(/\s+/).map(s=>s.replace(/^['"]|['"]$/g,'')).find(s=>s.startsWith(prefix)&&/^[A-Za-z0-9]+\/repair-napcat-process-mode\.mjs$/.test(s.slice(prefix.length)));if(!tools)fail('ORIGINAL_MODE_TOOL_NOT_FOUND');
  const env=Object.fromEntries(c.Config.Env.map(v=>{const i=v.indexOf('=');return[v.slice(0,i),v.slice(i+1)];})),hash=retainedModeHash;
  const checks={running:c.State.Running,restarting:c.State.Restarting===false,sameImage:c.Image===state.image,sameHostname:c.Config.Hostname===state.gatewayBefore.Config.Hostname,multiprocess:env.NAPCAT_DISABLE_MULTI_PROCESS==='0',gatewayConfigurationPreserved:hash(gatewayComparable(c,state.originalFlag))===hash(gatewayComparable(state.gatewayBefore,state.originalFlag)),composeChainMatches:hash(composeArgs(c).args)===hash([...state.role.compose.args,'-f',record+'/mode.json']),originalFilesUnchanged:state.files.every(f=>sha(f.path)===f.sha256)};
  if(!checks.originalFilesUnchanged)fail('ORIGINAL_COMPOSE_OR_ENV_CHANGED');
  const reader=new PublicNativeModeReviewReader(record,{run,env:reviewComposeEnvironment(inspect('gamehub-production-web-1'),inspect('gamehub-production-api-1'))});
  for(const [which,n,key,db]of [['api','gamehub-production-api-1','DATABASE_URL','gamehub-production-postgres-1'],['qq','mooyu-qq-worker-1','QQ_DATABASE_URL','mooyu-qq-postgres-1']]){const entries=inspect(n).Config.Env.filter(v=>v.startsWith(key+'='));if(entries.length!==1)fail('SINGLE_DATABASE_REFERENCE_REQUIRED');const u=new URL(entries[0].slice(key.length+1));if(!['postgres:','postgresql:'].includes(u.protocol))fail('DATABASE_REFERENCE_INVALID');reader.state.databases[which]={container:db,user:decodeURIComponent(u.username),database:decodeURIComponent(u.pathname.slice(1))};}
  const service=reader.model(state.role).services.napcat;reader.captureRole(structuredClone(state.role));assertGatewayPorts(c,service);assertGatewayUlimits(c,service);checks.declaredModelMatches=true;
  const ids=run(['ps','-aq']).split(/\s+/).filter(Boolean);if(!ids.length)fail('CONTAINER_INVENTORY_REQUIRED');const all=JSON.parse(run(['inspect',...ids])),others=all.filter(c=>c.Name!=='/'+name).map(c=>({id:c.Id,name:c.Name,image:c.Image,running:c.State.Running,started:c.State.StartedAt,restarts:c.RestartCount,config:c.Config,host:c.HostConfig,mounts:c.Mounts,networks:Object.entries(c.NetworkSettings.Networks??{}).map(([n,v])=>[n,(v.Aliases??[]).slice().sort()]).sort()})).sort((a,b)=>a.id.localeCompare(b.id));checks.otherContainersUnchanged=hash(others)===hash(state.othersBefore);
  const locks=['agent-cutover-files-20261122-r1','agent-cutover-files-post-paper-20261122-r1','agent-cutover-files-post-paper-20261123-r2'].map(n=>{const directory=root+'/'+n,s=fs.lstatSync(directory);if(!s.isDirectory()||s.isSymbolicLink())fail('OLD_RECORD_LAYOUT_CHANGED');if(json(directory+'/state.private.json').executionLocked!==true)fail('OLD_EXECUTION_LOCK_CHANGED');return fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).map(f=>{if(!f.isFile()||f.isSymbolicLink())fail('OLD_RECORD_LAYOUT_CHANGED');return[f.name,sha(directory+'/'+f.name),fs.statSync(directory+'/'+f.name).mode&0o777];});});checks.oldRecordsUnchanged=hash(locks)===hash(state.oldLocksBefore);
  const receipts=json(record+'/backup-receipt.private.json');checks.loginBackupsIntact=Array.isArray(receipts)&&receipts.length===2&&receipts.every(r=>['login-before-stop.tar','login-stopped.tar'].includes(r.file)&&r.archiveFullyRead===true&&r.ownerMetadataRetained===true&&fs.statSync(record+'/'+r.file).size===r.bytes&&sha(record+'/'+r.file)===r.sha256)&&receipts.some(r=>r.file==='login-stopped.tar'&&r.quiesced===true);
  checks.permissionsSchedulesAndSettingsMatch=hash(reader.invariants())===hash(state.domainBefore.invariants);
  const closed=state.othersBefore.filter(c=>isOutsidePaperWorker({Name:c.name,Config:c.config},[]));checks.bothPapersClosed=closed.length===2&&closed.every(old=>{const item=all.find(c=>c.Name===old.name);return item&&!item.State.Running&&item.HostConfig.RestartPolicy.Name==='no';});
  const processes=JSON.parse(run(['exec',name,'node','-e',processProbeCode]));checks.parentAndChildRunning=processes.count>=2&&processes.parentChildPair===true;
  const login=JSON.parse(run(['exec','-i','mooyu-qq-worker-1','node','--input-type=module','-e',nativeLoginReadProbe],{input:JSON.stringify({account:expectedAccount})})),after=inspect(name);checks.gatewayStableDuringAudit=after.Id===c.Id&&after.State.StartedAt===c.State.StartedAt&&after.RestartCount===c.RestartCount&&after.State.Running===true;
  const ok=Object.values(checks).every(v=>v===true),ready=!login.readFailed&&login.loggedIn&&login.coreReady&&login.coreOnline&&login.expectedAccount;
  verification={result:!ok?'READONLY_GATEWAY_MODE_HAS_BLOCKERS':ready?'READONLY_GATEWAY_MODE_LOGIN_READY':login.qrAvailable?'READONLY_GATEWAY_MODE_SCAN_REQUIRED':'READONLY_GATEWAY_MODE_LOGIN_PENDING',record,previousFailure:/^[A-Z][A-Z0-9_]{0,99}$/.test(failure.code??'')?failure.code:'RECORDED_FAILURE_REDACTED',checks,processes,login,historyComparison:'NOT_REPEATED_LIVE_DATA_CAN_ADVANCE',operationRecordModified:false,oldHostToolsImported:false};emit('VERIFICATION '+JSON.stringify(verification));
 }catch(e){errors.push({code:safe(e)});}
 const end={errors,servicesRestarted:false,configurationWritten:false,oldTasksRetried:false,oldHostToolsImported:false};emit('READONLY_END '+JSON.stringify(end));return{verification,...end};
}
