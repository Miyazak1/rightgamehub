// Fixed read probes only. No login, refresh, model invocation, configuration
// mutation or task creation is available through this module.
import http from 'node:http';import https from 'node:https';import {isIP} from 'node:net';
import {canonical,digest,environment} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const apiProbe="const http=require('http');const port=Number(process.env.API_PORT||3090);if(!Number.isSafeInteger(port)||port<1||port>65535)process.exit(2);const q=http.get({host:'127.0.0.1',port,path:'/ready',timeout:3000},r=>{let body='';r.on('data',b=>{body+=b;if(body.length>1048576)q.destroy();});r.on('end',()=>{try{const d=JSON.parse(body).data;console.log(JSON.stringify({ready:r.statusCode===200&&d?.status==='ready'&&d?.database===true&&d?.migrations?.ready===true,publicRevision:d?.migrations?.publicRevision}));}catch{process.exitCode=2;}});});q.on('error',()=>{process.exitCode=2});q.on('timeout',()=>q.destroy());";
const qqProbe="import fs from 'node:fs';import {createHmac,randomUUID} from 'node:crypto';const expected=JSON.parse(fs.readFileSync(0,'utf8')),secret=fs.readFileSync(process.env.QQ_ADMIN_SECRET_FILE,'utf8').trim(),timestamp=String(Date.now()),requestId=randomUUID(),body=JSON.stringify({operation:'status',actorId:process.env.QQ_ADMIN_AGENT_USER_ID,agentUserId:process.env.QQ_ADMIN_AGENT_USER_ID,args:{}});if(!/^[a-f0-9]{64}$/i.test(secret))throw Error('SECRET_REFERENCE');const signature=createHmac('sha256',secret).update('qq-admin-v1\\n'+timestamp+'\\n'+requestId+'\\n'+body).digest('hex'),r=await fetch('http://127.0.0.1:6780/control',{method:'POST',redirect:'error',signal:AbortSignal.timeout(3000),headers:{'content-type':'application/json','x-qq-time':timestamp,'x-qq-request':requestId,'x-qq-signature':signature},body}),raw=await r.text();if(raw.length>1048576)throw Error('LIMIT');const d=JSON.parse(raw).data;console.log(JSON.stringify({ready:r.status===200&&d?.paperEnabled===false&&d?.revision===expected.revision&&d?.loginRevision===expected.loginRevision&&JSON.stringify(d?.settings)===JSON.stringify(expected.settings)&&d?.binding?.botId===expected.botId&&d?.binding?.executionMode==='agent'&&d?.channelRuntime?.started===true&&d?.channelRuntime?.stopped===false&&d?.channelRuntime?.managed===true&&d?.channelRuntime?.executionMode==='agent'&&d?.plugins?.some(p=>p.id==='mooyu.qq'&&p.enabled===true&&p.activeVersion===true)&&d?.runtime?.available===true&&d?.runtime?.loggedIn===true&&d?.runtime?.coreReady===true&&d?.runtime?.ready===true&&d?.runtime?.accountMatches===true&&d?.runtime?.groupReady===true&&d?.runtime?.connected===true&&d?.runtime?.phase==='ready'&&d?.runtime?.observation==='fresh'&&Date.now()-Date.parse(d?.runtime?.checkedAt)>=0&&Date.now()-Date.parse(d?.runtime?.checkedAt)<=20000}));";
export function publicWebReadinessEndpoint(profile){
 if(profile?.role!=='web'||!Array.isArray(profile.ports))fail('PUBLIC_RELEASE_WEB_PROFILE_REQUIRED');
 const origin=profile.environment?.APP_DOMAIN;let u;
 try{u=new URL(origin?(origin.includes('://')?origin:'https://'+origin):'http://localhost');}catch{fail('PUBLIC_RELEASE_WEB_ORIGIN_REVIEW_REQUIRED');}
 if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)fail('PUBLIC_RELEASE_WEB_ORIGIN_REVIEW_REQUIRED');
 const target=Number(u.port||(u.protocol==='https:'?443:80)),bindings=profile.ports.filter(p=>p.target===target+'/tcp'),ipv4=bindings.filter(p=>!p.hostIp||isIP(p.hostIp)===4),selected=ipv4.length?ipv4:bindings;
 if(selected.length!==1||!/^\d+$/.test(selected[0].hostPort)||Number(selected[0].hostPort)<1||Number(selected[0].hostPort)>65535||selected[0].hostIp&&!isIP(selected[0].hostIp))fail('PUBLIC_RELEASE_WEB_EXISTING_PORT_REQUIRED');
 const b=selected[0],host=({'0.0.0.0':'127.0.0.1','::':'::1','':'127.0.0.1'})[b.hostIp??'']??b.hostIp;
 return {protocol:u.protocol,host,port:Number(b.hostPort),serverName:u.hostname.replace(/^\[|\]$/g,''),hostHeader:u.host,targetPort:target,path:'/'};
}
export function assertPublicReleaseProcessCommands(plan){
 if(!plan?.profiles||!plan.review?.roles)fail('PUBLIC_RELEASE_PROCESS_SCOPE_REQUIRED');
 for(const [role,command]of [['api',['node','apps/api/src/server.mjs']],['executor',['node','apps/api/src/agent-interaction-worker-cli.mjs']]])if(canonical(plan.profiles[role]?.config?.Cmd)!==canonical(command))fail('PUBLIC_RELEASE_DEFAULT_PROCESS_REQUIRED');
 const q=plan.profiles.qq?.config?.Cmd;if(!Array.isArray(q)||![3,4].includes(q.length)||q[0]!=='node'||q[1]!=='apps/qq-channel/src/cli.mjs'||typeof q[2]!=='string'||!q[2].startsWith('/')||q.length===4&&q[3]!=='--run'||plan.profiles.qq.environment.QQ_ADMIN_ENABLED!=='true'||plan.profiles.qq.environment.QQ_AGENT_INTERACTIONS_ENABLED!=='true')fail('PUBLIC_RELEASE_MANAGED_QQ_PROCESS_REQUIRED');
 return {web:publicWebReadinessEndpoint(plan.profiles.web),qqConfigPath:q[2]};
}
function webGet(endpoint){return new Promise((resolve,reject)=>{
 const q=(endpoint.protocol==='https:'?https:http).get({host:endpoint.host,port:endpoint.port,path:'/',headers:{host:endpoint.hostHeader,'accept-encoding':'identity'},...(endpoint.protocol==='https:'?{servername:endpoint.serverName,rejectUnauthorized:true}:{}),timeout:3000},r=>{const chunks=[];let bytes=0;r.on('data',b=>{bytes+=b.length;if(bytes>2*1024**2)q.destroy();else chunks.push(b);});r.on('end',()=>resolve({status:r.statusCode,body:Buffer.concat(chunks)}));r.on('error',reject);});q.on('error',reject);q.on('timeout',()=>q.destroy());
});}
export async function verifyPublicReleaseRoleReady({role,container,plan,run,qqExpected,timeoutMilliseconds=90000}){
 if(!['api','executor','web','qq'].includes(role)||!container?.State?.Running||!container.Id||typeof run!=='function'||!Number.isSafeInteger(timeoutMilliseconds)||timeoutMilliseconds<1000||timeoutMilliseconds>120000)fail('PUBLIC_RELEASE_READINESS_SCOPE_REQUIRED');
 const startedAt=Date.parse(container.State.StartedAt),deadline=Date.now()+timeoutMilliseconds;let last='PUBLIC_RELEASE_ROLE_NOT_READY';
 const endpoint=role==='web'?publicWebReadinessEndpoint(plan.profiles.web):null;
 for(;;){
  try{
   const fresh=JSON.parse(await run(['inspect',container.Id]))[0];if(fresh?.Id!==container.Id||!fresh.State?.Running||fresh.RestartCount!==0||fresh.State.StartedAt!==container.State.StartedAt)fail('PUBLIC_RELEASE_TARGET_PROCESS_CHANGED');
   let ready=false;
   if(role==='executor'){const logs=await run(['logs','--since',container.State.StartedAt,'--tail','2000',container.Id]);ready=logs.split(/\r?\n/).some(l=>{try{const d=JSON.parse(l);return d.service==='agent-interactions'&&d.event==='consumer-started'&&d.pid===1&&d.startupWindowClear===true&&d.oldTasksRetried===false&&Date.parse(d.at)>=startedAt;}catch{return false;}});}
   else if(role==='api'){const d=JSON.parse(await run(['exec',container.Id,'node','-e',apiProbe]));ready=d.ready===true&&d.publicRevision===plan.preflight.expectedSchema.revision;}
   else if(role==='web'){const expected=await run(['exec',container.Id,'/bin/cat','/srv/gamehub/index.html'],{raw:true}),response=await webGet(endpoint);ready=response.status===200&&digest(response.body)===digest(expected);}
   else{if(!qqExpected||typeof qqExpected.botId!=='string'||!qqExpected.settings)fail('PUBLIC_RELEASE_QQ_BINDING_REQUIRED');const d=JSON.parse(await run(['exec','-i',container.Id,'node','--input-type=module','-e',qqProbe],{input:JSON.stringify(qqExpected)}));ready=d.ready===true;}
   if(ready)return {ready:true,targetId:container.Id,role,probe:role==='web'?'exact-served-index':role==='qq'?'readonly-signed-status':role==='api'?'actual-ready-endpoint':'fresh-pid-one-startup',modelsInvoked:false,messagesSent:false,loginRequested:false};
  }catch(e){if(e.code==='PUBLIC_RELEASE_TARGET_PROCESS_CHANGED'||e.code==='PUBLIC_RELEASE_QQ_BINDING_REQUIRED')throw e;last=role==='qq'?'PUBLIC_RELEASE_QQ_READY_OR_LOGIN_REVIEW_REQUIRED':'PUBLIC_RELEASE_ROLE_NOT_READY';}
  if(Date.now()>=deadline)fail(last);await new Promise(r=>setTimeout(r,500));
 }
}
