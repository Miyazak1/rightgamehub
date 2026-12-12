import{qqSignature}from'../apps/api/src/qq-admin-protocol.mjs';
import crypto from'node:crypto';import fs from'node:fs';import path from'node:path';import{spawnSync}from'node:child_process';
const dir=path.resolve(process.argv[2]??''),action=process.argv[3]??'snapshot';if(!dir.toLowerCase().startsWith('e:\\codexdata\\build\\right\\agent-server-preflight\\20261201\\')||!['snapshot','disconnect'].includes(action))throw Error('LOCAL_UNIFIED_LAB_REQUIRED');
const s=JSON.parse(fs.readFileSync(path.join(dir,'private/observer.private.json'),'utf8'));if(s.schemaVersion!=='qq-shared-live-observer-v1'||!/^qq_shared_live_[a-f0-9]{32}$/.test(s.labId))throw Error('LOCAL_SHARED_LAB_REQUIRED');
const lab=JSON.parse(fs.readFileSync(path.join(dir,'lab.json'),'utf8'));if(lab.labId!==s.labId)throw Error('LOCAL_LAB_IDENTITY_REQUIRED');
const docker=args=>{const r=spawnSync('docker',args,{encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024,windowsHide:true});if(r.status!==0)throw Error('LOCAL_DOCKER_CHECK_FAILED');return r.stdout;};
const inspect=name=>{const c=JSON.parse(docker(['inspect',name]))[0];if((name===s.containers.gateway?c.Id!==lab.priorLocalContainers.gateway.id:c.Config.Labels?.[s.label]!==s.id)||!c.State.Running)throw Error('LOCAL_CONTAINER_OWNER_REQUIRED');return c;};
const endpoint=(name,key)=>{const b=inspect(name).NetworkSettings.Ports[key]?.[0];if(b?.HostIp!=='127.0.0.1')throw Error('LOCAL_LOOPBACK_REQUIRED');return'http://127.0.0.1:'+b.HostPort;};
const request=async(url,token,method='GET')=>{const r=await fetch(url,{method,headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('LOCAL_ENDPOINT_UNAVAILABLE');return r.json();};
const runtime=async()=>{const body=JSON.stringify({operation:'status',actorId:s.ownerId,agentUserId:s.agentId,args:{}}),time=String(Date.now()),id=crypto.randomUUID();const r=await fetch(endpoint(s.containers.worker,'6780/tcp')+'/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(s.secret,time,id,body)},body,signal:AbortSignal.timeout(12000)}),v=await r.json();if(!r.ok)throw Error('LOCAL_RUNTIME_READ_REQUIRED');return v.data.runtime;};
const state=async()=>({runtime:await runtime(),api:await request(endpoint(s.containers.api,'3090/tcp')+'/lab/state',s.browserToken),worker:await request(endpoint(s.containers.worker,'6790/tcp')+'/test-state',s.testActionToken)});
const record={at:new Date().toISOString(),labId:s.labId,action,productionTouched:false,oldTasksRetried:false};
if(action==='snapshot')record.database=JSON.parse(docker(['exec',s.containers.api,'node','/app/scripts/qq-shared-live-audit.mjs']));
if(action==='disconnect'){
 const identities=()=>Object.fromEntries(['api','worker','database','gateway'].map(role=>{const c=inspect(s.containers[role]);return[role,{id:c.Id,startedAt:c.State.StartedAt,image:c.Image,restarts:c.RestartCount}];}));
 record.before=await state();record.beforeContainers=identities();record.result=await request(endpoint(s.containers.worker,'6790/tcp')+'/disconnect-transport',s.testActionToken,'POST');record.samples=[];
 for(let i=0;i<20;i++){const sample=await request(endpoint(s.containers.worker,'6790/tcp')+'/test-state',s.testActionToken);record.samples.push({at:new Date().toISOString(),connected:sample.connected});if(i>0&&sample.connected)break;await new Promise(r=>setTimeout(r,1500));}
 record.after=await state();record.afterContainers=identities();record.sameContainers=JSON.stringify(record.beforeContainers)===JSON.stringify(record.afterContainers);record.recovered=record.samples.some(x=>!x.connected)&&record.samples.at(-1).connected;
}
const file=action+'-'+Date.now()+'.json';fs.writeFileSync(path.join(dir,file),JSON.stringify(record,null,2));console.log(JSON.stringify({file,...record}));
