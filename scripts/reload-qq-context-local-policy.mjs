import fs from'node:fs';import path from'node:path';import{spawnSync}from'node:child_process';
const dir=path.resolve(process.argv[2]??'');
if(!dir.toLowerCase().startsWith('e:\\codexdata\\build\\right\\agent-server-preflight\\20261129\\'))throw Error('LOCAL_LAB_ONLY');
const s=JSON.parse(fs.readFileSync(path.join(dir,'private/observer.private.json'),'utf8'));
const run=argv=>{const r=spawnSync('docker',argv,{encoding:'utf8',timeout:45000,maxBuffer:2*1024*1024,windowsHide:true});if(r.status!==0)throw Error('LOCAL_DOCKER_FAILED');return r.stdout;};
function inspect(name){const c=JSON.parse(run(['inspect',name]))[0];if(c.Config.Labels?.[s.label]!==s.id)throw Error('LAB_OWNER_REQUIRED');return c;}
function endpoint(name,key){const b=inspect(name).NetworkSettings.Ports[key]?.[0];if(b?.HostIp!=='127.0.0.1')throw Error('LOOPBACK_REQUIRED');return'http://127.0.0.1:'+b.HostPort;}
async function read(name,key,p,token){const r=await fetch(endpoint(name,key)+p,{headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('LOCAL_STATE_UNAVAILABLE');return r.json();}
const snapshot=()=>Object.fromEntries(Object.entries(s.containers).map(([k,n])=>{const c=inspect(n);return[k,{id:c.Id,image:c.Image,startedAt:c.State.StartedAt,restarts:c.RestartCount,mounts:c.Mounts.map(x=>({source:x.Source,destination:x.Destination})).sort((a,b)=>a.destination.localeCompare(b.destination))}];}));
const before=snapshot(),api=await read(s.containers.api,'3090/tcp','/lab/state',s.browserToken),worker=await read(s.containers.worker,'6790/tcp','/test-state',s.testActionToken);
if(api.interactions.some(x=>['queued','running','waiting'].includes(x.state))||worker.states.some(x=>['queued','generating','ready','sending'].includes(x.status)&&x.count>0))throw Error('DRAINED_NEW_LAB_REQUIRED');
const proof={at:new Date().toISOString(),before,providerCallsBefore:api.provider.calls,interactionsBefore:api.interactions.map(x=>({id:x.id,state:x.state})),scope:[s.containers.api,s.containers.worker],productionTouched:false,oldTasksRetried:false};
fs.writeFileSync(path.join(dir,'policy-reload-before.json'),JSON.stringify(proof,null,2));
run(['stop','--time','20',s.containers.api]);run(['stop','--time','20',s.containers.worker]);
run(['start',s.containers.api]);run(['start',s.containers.worker]);
let ready=false;for(let i=0;i<30;i++){try{await read(s.containers.api,'3090/tcp','/lab/state',s.browserToken);await read(s.containers.worker,'6790/tcp','/test-state',s.testActionToken);ready=true;break;}catch{}await new Promise(r=>setTimeout(r,1000));}
if(!ready)throw Error('LOCAL_RELOAD_NOT_READY');
proof.after=snapshot();const afterApi=await read(s.containers.api,'3090/tcp','/lab/state',s.browserToken);
proof.providerCallsAfter=afterApi.provider.calls;proof.interactionsAfter=afterApi.interactions.map(x=>({id:x.id,state:x.state}));
proof.gatewayAndDatabaseUnchanged=['gateway','database'].every(k=>JSON.stringify(before[k])===JSON.stringify(proof.after[k]));
proof.allContainersImagesAndMountsRetained=Object.keys(before).every(k=>['id','image','mounts'].every(p=>JSON.stringify(before[k][p])===JSON.stringify(proof.after[k][p])));
proof.noTaskOrProviderReplay=proof.providerCallsBefore===proof.providerCallsAfter&&JSON.stringify(proof.interactionsBefore)===JSON.stringify(proof.interactionsAfter);
fs.writeFileSync(path.join(dir,'policy-reload-proof.json'),JSON.stringify(proof,null,2));console.log(JSON.stringify(proof));
