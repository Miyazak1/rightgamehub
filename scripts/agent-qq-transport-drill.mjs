// Reset one exact established TCP tuple. No firewall changes or service restarts.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {fail,run,inspect,json,writeNew,env,sample,healthy,wait,context,newRecord,safeError,sqlJSON,privateFile} from './agent-recovery-drill-common.mjs';
import {WORK_QUERY_POLICY} from './agent-recovery-terminal-work-policy.mjs';

function ipv4(v) { return typeof v==='string'&&/^\d+\.\d+\.\d+\.\d+$/.test(v)&&v.split('.').every(n=>Number(n)<=255); }
export function socketTuple(raw,{localIP,peerIP,port=6700}) {
  if(!ipv4(localIP)||!ipv4(peerIP)||localIP===peerIP||port!==6700) fail('SOCKET_ENDPOINT_INVALID');
  const lines=raw.trim().split(/\r?\n/).filter(Boolean);
  if(lines.length!==1) fail('EXACTLY_ONE_ESTABLISHED_SOCKET_REQUIRED');
  const m=lines[0].trim().match(/^(?:ESTAB\s+)?\d+\s+\d+\s+([0-9.]+):(\d+)\s+([0-9.]+):(\d+)$/);
  if(!m||m[1]!==localIP||m[3]!==peerIP||Number(m[2])!==port||Number(m[4])<1||Number(m[4])>65535) fail('SOCKET_PEER_MISMATCH');
  return {localIP,localPort:port,peerIP,peerPort:Number(m[4])};
}
export function killFilter(t) {
  // No shell evaluation: ss receives each filter token as its own argument.
  socketTuple(`0 0 ${t.localIP}:${t.localPort} ${t.peerIP}:${t.peerPort}`,{localIP:t.localIP,peerIP:t.peerIP});
  return ['-4','-K','state','established','src',t.localIP,'sport','=',':'+t.localPort,'dst',t.peerIP,'dport','=',':'+t.peerPort];
}
function endpoints() {
  const worker=inspect('mooyu-qq-worker-1'),gateway=inspect('mooyu-qq-napcat-1');
  const pairs=Object.entries(worker.NetworkSettings.Networks).flatMap(([n,w])=>{
    const g=gateway.NetworkSettings.Networks[n];return g&&ipv4(w.IPAddress)&&ipv4(g.IPAddress)?[{localIP:w.IPAddress,peerIP:g.IPAddress}]:[];
  });
  if(pairs.length!==1||!Number.isInteger(worker.State.Pid)||worker.State.Pid<=1||!worker.State.Running||!gateway.State.Running||worker.State.Health?.Status!=='healthy') fail('TRANSPORT_NAMESPACE_UNCERTAIN');
  const e=env(worker);if(e.QQ_PORT&&e.QQ_PORT!=='6700') fail('NONSTANDARD_ONEBOT_PORT_REVIEW_REQUIRED');
  return {pid:worker.State.Pid,...pairs[0]};
}
const readSockets=e=>run('nsenter',['-t',String(e.pid),'-n','ss','-4Htn','state','established','(','sport','=',':6700',')']);
export async function observeReconnect({initial,faultAt,readTuple,readSample,sleep=wait,now=Date.now,timeout=90000}) {
  const samples=[];let newTuple=null,firstRecovery=null;
  while(now()-faultAt<timeout) {
    let s=null,t=null;try { t=readTuple();s=readSample(); }catch { /* Transient reads are bounded and never trigger retries of a fault. */ }
    const ready=t&&t.peerPort!==initial.peerPort&&healthy(s,now())&&Date.parse(s.runtime.verifiedAt)>faultAt;
    if(ready) {
      newTuple=t;firstRecovery??=now();
      if(!samples.some(x=>x.verifiedAt===s.runtime.verifiedAt)) samples.push({verifiedAt:s.runtime.verifiedAt,connected:true,loggedIn:true});
      if(samples.length>=3) return {reconnectedMilliseconds:firstRecovery-faultAt,observedMilliseconds:now()-faultAt,freshHealthySnapshots:samples.length,newTupleObserved:true,loginRetained:true};
    }
    await sleep(1000);
  }
  fail('AUTOMATIC_RECONNECT_NOT_PROVEN_NO_RETRY');
}
export async function main(argv=process.argv.slice(2)) {
  const [mode,reportFile,receiptDir]=argv;if(!['plan','disconnect-once','verify-new-reply'].includes(mode)) fail('EXPLICIT_TRANSPORT_MODE_REQUIRED');
  const ctx=await context(reportFile,{completedReadOnlyWork:true});ctx.assertIdle();ctx.assertPreserved();
  if(!healthy(sample())) fail('FRESH_HEALTHY_LOGIN_REQUIRED');
  if(mode==='verify-new-reply') {
    if(!/^\/www\/backup\/gamehub\/agent-qq-transport-drill-20261203-[A-Za-z0-9]{6}$/.test(receiptDir??'')) fail('EXACT_DRILL_RECORD_REQUIRED');
    const receipt=json(privateFile(path.join(receiptDir,'receipt.json'))),fault=json(privateFile(path.join(receiptDir,'fault-issued.json')));
    if(receipt.result!=='QQ_SINGLE_TRANSPORT_AUTORECONNECT_ACCEPTED'||fault.record!==receiptDir||!/^2026-12-03T[0-9:.]+Z$/.test(fault.at)) fail('SUCCESSFUL_DRILL_RECORD_REQUIRED');
    const rows=sqlJSON(ctx.db.qq,"SELECT COALESCE(json_agg(t),'[]'::json) FROM (SELECT m.status,l.interaction_id,((m.status='delivered' AND btrim(m.reply)='恢复成功8137' AND m.remote_message_id IS NOT NULL) OR EXISTS(SELECT 1 FROM mooyu_qq.agent_deliveries d JOIN mooyu_qq.messages r ON r.channel_id=d.channel_id AND r.message_id=d.message_id WHERE d.channel_id=m.channel_id AND d.source_message_id=m.message_id AND r.status='delivered' AND r.remote_message_id IS NOT NULL AND btrim(r.reply)='恢复成功8137')) AS expected_native_reply FROM mooyu_qq.messages m LEFT JOIN mooyu_qq.agent_links l ON l.channel_id=m.channel_id AND l.message_id=m.message_id WHERE m.channel_id='3922489710:905757031' AND m.user_id='495469022' AND m.created_at>='"+fault.at+"'::timestamptz AND position('线上恢复验收20261203' in m.input_text)>0) t");
    if(rows.length!==1||rows[0].status!=='delivered'||rows[0].expected_native_reply!==true||!/^[a-f0-9-]{36}$/.test(rows[0].interaction_id??'')) fail('ONE_NEW_NATIVE_REPLY_NOT_CONFIRMED');
    const r=sqlJSON(ctx.db.api,"SELECT row_to_json(t) FROM (SELECT i.state,r.status,(SELECT count(*)::int FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id WHERE a.run_id=i.run_id) AS calls,(SELECT count(*)::int FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id WHERE a.run_id=i.run_id AND p.status='succeeded') AS succeeded FROM agent_interactions i JOIN agent_runs r ON r.id=i.run_id WHERE i.id='"+rows[0].interaction_id+"') t");
    if(r?.state!=='completed'||r.status!=='succeeded'||r.calls!==1||r.succeeded!==1) fail('NEW_REPLY_PROVIDER_RECEIPT_MISMATCH');
    ctx.assertPreserved();return {result:'QQ_TRANSPORT_RECOVERY_NEW_ROUNDTRIP_ACCEPTED',record:receiptDir,matchingRequests:1,nativeReplyConfirmed:true,providerCalls:1,successfulProviderCalls:1,auditModelsInvoked:false,oldTasksRetried:false,servicesRestarted:false};
  }
  const capsFile='/www/backup/gamehub/qq-independent-guardian-20261124-r1/recovery-state.private.json',
    caps=json(capsFile),attempts=JSON.stringify(caps.attempts);
  if(caps.manualRequired!==false) fail('GUARDIAN_MANUAL_REVIEW_PENDING');
  const e=endpoints(),tuple=socketTuple(readSockets(e),e);
  const plan={result:'QQ_SINGLE_TRANSPORT_DRILL_PLAN_READY',outboxPolicy:WORK_QUERY_POLICY,oneExactSocket:true,disconnects:1,maximumObservationSeconds:90,
    serviceRestarts:0,loginOrQRRequests:0,modelCalls:0,messagesSent:0,oldTasksRetried:false,firewallChanged:false};
  if(mode==='plan') return plan;
  // The shell wrapper holds the guardian's existing OS mutex for this operation.
  // Never removes, rewrites or reclaims any old application lock.
  if(process.env.AGENT_QQ_DRILL_GUARDIAN_MUTEX!=='held') fail('GUARDIAN_MUTEX_WRAPPER_REQUIRED');
  const lockCheck=await import('node:child_process');
  if(lockCheck.spawnSync('flock',['-n','/var/lock/mooyu-qq-guardian.lock','true']).status===0) fail('GUARDIAN_MUTEX_NOT_HELD');
  const dir=newRecord('agent-qq-transport-drill-20261203-');
  writeNew(path.join(dir,'before.private.json'),{createdAt:new Date().toISOString(),plan,tuple,pid:e.pid,containers:ctx.containers,guardianAttempts:attempts});
  try {
    ctx.assertIdle();ctx.assertPreserved();
    const current=endpoints();if(current.pid!==e.pid||JSON.stringify(socketTuple(readSockets(current),current))!==JSON.stringify(tuple)) fail('TRANSPORT_CHANGED_BEFORE_FAULT');
    // Durable marker precedes the only fault. This record can never be replayed.
    const faultAt=Date.now(),fault={at:new Date(faultAt).toISOString(),faults:1,record:dir};
    writeNew('/www/backup/gamehub/agent-qq-transport-fault-20261203.private.json',fault);
    writeNew(path.join(dir,'fault-issued.json'),fault);
    run('nsenter',['-t',String(e.pid),'-n','ss',...killFilter(tuple)]);
    const recovered=await observeReconnect({initial:tuple,faultAt,readTuple:()=>socketTuple(readSockets(e),e),readSample:sample});
    ctx.assertIdle();ctx.assertPreserved();
    if(JSON.stringify(json(capsFile).attempts)!==attempts) fail('NATIVE_RESTART_ATTEMPT_CHANGED');
    const result={result:'QQ_SINGLE_TRANSPORT_AUTORECONNECT_ACCEPTED',record:dir,...recovered,oneFaultIssued:true,
      productionContainersUnchanged:true,authorityAndDefinitionsUnchanged:true,oldLocksUnchanged:true,nativeRecoveryAttemptsUnchanged:true,
      servicesRestarted:false,qrOrLoginRequested:false,modelsInvoked:false,messagesSent:false,oldTasksRetried:false,
      nativeQQOfflineRecoveryTested:false,realPostRecoveryReplyPending:true,longTermStabilityProven:false};
    writeNew(path.join(dir,'receipt.json'),result);return result;
  }catch(e) { const r={result:'QQ_TRANSPORT_DRILL_STOPPED',record:dir,code:safeError(e),automaticRetry:false,servicesRestartedByDrill:false};writeNew(path.join(dir,'stopped.json'),r);throw Object.assign(Error(r.code),{summary:r}); }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)
  main().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.log(JSON.stringify(e.summary??{result:'QQ_TRANSPORT_DRILL_STOPPED',code:safeError(e)}));process.exitCode=1;});
