import fs from 'node:fs';import path from 'node:path';import{spawnSync}from'node:child_process';import{randomUUID}from'node:crypto';
import{agentContextChannelSignature,AGENT_CHANNEL_CONTEXT_PATH}from'../apps/api/src/agent-channel-context-protocol.mjs';
const dir=path.resolve(process.argv[2]??''),action=process.argv[3]??'snapshot';
if(!dir.toLowerCase().startsWith('e:\\codexdata\\build\\right\\agent-server-preflight\\20261129\\')||!['snapshot','permissions','disconnect'].includes(action))throw Error('LOCAL_TEST_SCOPE_REQUIRED');
const s=JSON.parse(fs.readFileSync(path.join(dir,'private/observer.private.json'),'utf8'));
const exec=argv=>{const r=spawnSync('docker',argv,{encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024,windowsHide:true});if(r.status!==0)throw Error('LOCAL_DOCKER_READ_FAILED');return r.stdout;};
function inspect(name){const c=JSON.parse(exec(['inspect',name]))[0];if(c.Config.Labels?.[s.label]!==s.id||!c.State.Running)throw Error('LOCAL_OWNER_REQUIRED');return c;}
const endpoint=(name,key)=>{const b=inspect(name).NetworkSettings.Ports[key]?.[0];if(b?.HostIp!=='127.0.0.1')throw Error('LOOPBACK_REQUIRED');return 'http://127.0.0.1:'+b.HostPort;};
async function request(url,token,method='GET'){const r=await fetch(url,{method,headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});return{httpStatus:r.status,...await r.json()};}
const apiUrl=endpoint(s.containers.api,'3090/tcp'),workerUrl=endpoint(s.containers.worker,'6790/tcp');
async function state(){return{api:await request(apiUrl+'/lab/state',s.browserToken),worker:await request(workerUrl+'/test-state',s.testActionToken)};}
const record={at:new Date().toISOString(),action,labId:s.labId,productionTouched:false,oldTasksRetried:false};
if(action==='snapshot')record.database=JSON.parse(exec(['exec',s.containers.api,'node','/app/scripts/qq-context-live-db-audit.mjs']));
if(action==='permissions'){
 const baseline=await state(),target=baseline.api.interactions[0];if(!target||target.state!=='completed')throw Error('DELIVERED_BASELINE_REQUIRED');
 // Read only the isolated new row's identifiers; never copy foreign contents.
 const settings=JSON.parse(fs.readFileSync(path.join(dir,'private/worker.private.json'),'utf8'));
 const caller=(JSON.parse(exec(['exec',s.containers.api,'node','/app/scripts/qq-context-live-db-audit.mjs']))).api.messages[0].actorSuffix;
 const actor=settings.config.allowedUsers.find(x=>x.endsWith(caller)),other=settings.config.allowedUsers.find(x=>x!==actor);
 const base={channel:'qq',actorRef:actor,botId:settings.config.botId,groupId:settings.config.groupId,conversationRef:[settings.config.botId,settings.config.groupId,actor].join(':'),eventRef:'1'};
 const tests=[['unsigned',base,null],['other-allowed-participant',{...base,actorRef:other,conversationRef:[base.botId,base.groupId,other].join(':')},404],['unlisted-participant',{...base,actorRef:'100000009',conversationRef:[base.botId,base.groupId,'100000009'].join(':')},403],['other-group',{...base,groupId:'100000008',conversationRef:[base.botId,'100000008',actor].join(':')},403],['other-bot',{...base,botId:'100000007',conversationRef:['100000007',base.groupId,actor].join(':')},403]];
 record.probes=[];
 for(const[name,origin,expected]of tests){const body={agentId:s.agentId,operation:'delivery-check',origin,interactionId:target.id},time=String(Date.now()),id=randomUUID(),headers={'content-type':'application/json'};
  if(name!=='unsigned')Object.assign(headers,{'x-agent-channel-time':time,'x-agent-channel-request':id,'x-agent-channel-signature':agentContextChannelSignature(s.secret,time,id,body)});
  const r=await fetch(apiUrl+AGENT_CHANNEL_CONTEXT_PATH,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(15000)}),v=await r.json();
  record.probes.push({name,httpStatus:r.status,code:v.error?.code??null,dataReturned:v.data!==undefined,passed:r.status===(expected??401)&&v.data===undefined});
 }
 record.before=baseline;record.after=await state();record.passed=record.probes.every(x=>x.passed)&&record.before.api.provider.calls===record.after.api.provider.calls&&record.before.api.interactions.length===record.after.api.interactions.length;
}
if(action==='disconnect'){
 const summarize=()=>Object.fromEntries(Object.entries(s.containers).map(([k,n])=>{const c=inspect(n);return[k,{id:c.Id,image:c.Image,startedAt:c.State.StartedAt,restarts:c.RestartCount,mounts:c.Mounts.map(x=>({source:x.Source,destination:x.Destination})).sort((a,b)=>a.destination.localeCompare(b.destination))}];}));
 record.before=await state();record.beforeContainers=summarize();record.result=await request(workerUrl+'/disconnect-transport',s.testActionToken,'POST');
 if(record.result.httpStatus!==200)throw Error('DISCONNECT_PRECONDITION_FAILED');
 record.samples=[];
 for(let i=0;i<20;i++){const sample=await request(workerUrl+'/test-state',s.testActionToken);record.samples.push({at:new Date().toISOString(),connected:sample.connected});if(i>0&&sample.connected)break;await new Promise(r=>setTimeout(r,1500));}
 record.after=await state();record.afterContainers=summarize();record.sameContainersAndLoginMounts=JSON.stringify(record.beforeContainers)===JSON.stringify(record.afterContainers);
 record.transportRecovered=record.samples.some(x=>!x.connected)&&record.samples.at(-1).connected===true;
}
const file=action+'-'+Date.now()+'.json';fs.writeFileSync(path.join(dir,file),JSON.stringify(record,null,2)+'\n');console.log(JSON.stringify({file,...record}));
