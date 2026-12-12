// Exact historical pure guardian configuration and inert QR probe text.
// No original deployment module or host runner is imported or executed.
import {QQ_RELEASE_STAGE} from './qq-independent-release-common.mjs';
const ROOT='/www/backup/gamehub';
const STATE_ROOT=ROOT+'/qq-independent-guardian-20261124-r1';
const SERVICE='mooyu-qq-guardian.service';
const TIMER='mooyu-qq-guardian.timer';
const fail=code=>{throw Error(code);};
export const QQ_SCAN_PROBE=String.raw`import fs from 'node:fs';import {randomUUID} from 'node:crypto';import {qqSignature} from '/app/apps/api/src/qq-admin-protocol.mjs';
const secret=fs.readFileSync(process.env.QQ_ADMIN_SECRET_FILE,'utf8').trim(),agent=process.env.QQ_ADMIN_AGENT_USER_ID,time=String(Date.now()),id=randomUUID(),body=JSON.stringify({operation:'qr',actorId:agent,agentUserId:agent,args:{}});
const r=await fetch('http://127.0.0.1:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(secret,time,id,body)},body,signal:AbortSignal.timeout(12000)}),v=await r.json();
console.log(JSON.stringify(r.ok?{result:'QR_READY_USE_WEB_UI',qrAvailable:typeof v.data?.qrText==='string',qrContentPrinted:false}:v.error?.code==='QQ_ALREADY_LOGGED_IN'?{result:'ALREADY_LOGGED_IN_QR_GUARD_CONFIRMED',loginPreserved:true}:{result:'QR_CHECK_PENDING',code:/^QQ_[A-Z0-9_]+$/.test(v.error?.code??'')?v.error.code:'QQ_CONTROL_UNAVAILABLE'}));`;
export function guardianUnits({runtime,stage,stateRoot}){
 if(!/^\/root\/mooyu-(qq-gateway|github-search)-runtime-20261124-[A-Za-z0-9]+\/node$/u.test(runtime)||stage!==QQ_RELEASE_STAGE||stateRoot!==STATE_ROOT)fail('QQ_GUARDIAN_PATH_REVIEW_REQUIRED');
 const service=`[Unit]\nDescription=MOOYU QQ bounded native gateway recovery\nAfter=docker.service\nRequisite=docker.service\n[Service]\nType=oneshot\nUser=root\nUMask=0077\nExecStart=${runtime} ${stage}/scripts/qq-plugin-guardian.mjs recover ${stateRoot}/config.private.json ${stateRoot}\nTimeoutStartSec=600\nNice=10\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=read-only\nPrivateTmp=true\nReadWritePaths=${stateRoot} /var/lock\nStandardOutput=journal\nStandardError=journal\n`;
 const timer='[Unit]\nDescription=Check independent QQ recovery policy\n[Timer]\nOnBootSec=90\nOnUnitInactiveSec=20\nAccuracySec=2\nUnit='+SERVICE+'\n[Install]\nWantedBy=timers.target\n';return {[SERVICE]:service,[TIMER]:timer};
}
