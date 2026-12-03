import fs from'node:fs';import path from'node:path';import{spawnSync}from'node:child_process';import{createHash}from'node:crypto';
const dir=path.resolve(process.argv[2]??'');
if(!dir.toLowerCase().startsWith('e:\\codexdata\\build\\right\\agent-server-preflight\\20261130\\'))throw Error('ISOLATED_LOCAL_LAB_REQUIRED');
const s=JSON.parse(fs.readFileSync(path.join(dir,'private/observer.private.json'),'utf8')),o=JSON.parse(fs.readFileSync(path.join(dir,'observer.json'),'utf8'));
if(o.labId!==s.labId||new URL(o.url).hostname!=='127.0.0.1')throw Error('LOCAL_OBSERVER_REQUIRED');
function containers(){return Object.fromEntries(Object.entries(s.containers).map(([k,name])=>{
 const r=spawnSync('docker',['inspect',name],{encoding:'utf8',timeout:10000,windowsHide:true,maxBuffer:1024*1024});if(r.status!==0)throw Error('LOCAL_CONTAINER_READ_FAILED');
 const c=JSON.parse(r.stdout)[0];if(k==='gateway'?(c.Config.Labels?.['right.qq.context-live']!=='592466643a2e15555bd0b254907dbb5b'):c.Config.Labels?.[s.label]!==s.id)throw Error('LOCAL_OWNER_MISMATCH');
 return[k,{id:c.Id,image:c.Image,startedAt:c.State.StartedAt,restarts:c.RestartCount,running:c.State.Running,mountHash:createHash('sha256').update(JSON.stringify(c.Mounts.map(x=>({source:x.Source,destination:x.Destination})).sort((a,b)=>a.destination.localeCompare(b.destination)))).digest('hex')}];
}));}
const proof={at:new Date().toISOString(),labId:s.labId,beforeContainers:containers(),samples:[],productionTouched:false,oldTasksRetried:false,servicesRestarted:false};
for(let i=0;i<8;i++){
 try{const response=await fetch(o.url+'/state',{signal:AbortSignal.timeout(10000)}),v=await response.json(),r=v.runtime??{},age=Date.now()-Date.parse(r.verifiedAt);
  proof.samples.push({at:new Date().toISOString(),httpStatus:response.status,verifiedAt:r.verifiedAt,ageMs:age,phase:r.phase,loggedIn:r.loggedIn,coreReady:r.coreReady,accountMatches:r.accountMatches,groupReady:r.groupReady,connected:r.connected,observation:r.observation,paperEnabled:v.paperEnabled,
   healthy:response.ok&&r.loggedIn===true&&r.coreReady===true&&r.accountMatches===true&&r.groupReady===true&&r.connected===true&&r.observation==='fresh'&&Number.isFinite(age)&&age>=0&&age<15000&&v.paperEnabled===false});
 }catch{proof.samples.push({at:new Date().toISOString(),healthy:false,code:'LOCAL_OBSERVATION_UNAVAILABLE'});}
 if(i<7)await new Promise(r=>setTimeout(r,8000));
}
proof.afterContainers=containers();proof.containersUnchanged=JSON.stringify(proof.beforeContainers)===JSON.stringify(proof.afterContainers);
proof.distinctFreshSamples=new Set(proof.samples.filter(x=>x.healthy).map(x=>x.verifiedAt)).size;
proof.observedMs=Date.parse(proof.samples.at(-1).at)-Date.parse(proof.samples[0].at);
proof.passed=proof.samples.every(x=>x.healthy)&&proof.distinctFreshSamples===8&&proof.containersUnchanged;
proof.result=proof.passed?'LOCAL_POST_RECONNECT_OBSERVATION_PASSED':'LOCAL_POST_RECONNECT_OBSERVATION_REVIEW_REQUIRED';
const file='stability-'+Date.now()+'.json';fs.writeFileSync(path.join(dir,file),JSON.stringify(proof,null,2));console.log(JSON.stringify({file,...proof}));
