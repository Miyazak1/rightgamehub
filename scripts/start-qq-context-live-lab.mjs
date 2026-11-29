import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import{spawnSync}from'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),args=process.argv.slice(2),out=path.resolve(args[0]??'');
const resume=args[2]==='--resume-local-api';
if(args.length!==(resume?3:2)||args[1]!=='--authorized-live-account'||!out.toLowerCase().startsWith('e:\\codexdata\\build\\right\\agent-server-preflight\\20261129\\')||(!resume&&fs.existsSync(out)))throw Error('NEW_LOCAL_LAB_AND_AUTH_REQUIRED');
const resumed=resume?JSON.parse(fs.readFileSync(path.join(out,'private/api.private.json'),'utf8')):null;
if(resume){const previous=JSON.parse(fs.readFileSync(path.join(out,'lab.json'),'utf8'));if(previous.failure!=='LOCAL_API_NOT_READY'||previous.labId!==resumed.labId)throw Error('OWN_API_SETUP_FAILURE_REQUIRED');}
const source='E:/CODE/Right/private-deployments/agent-interactions/20261120123435-6b8162/session.private.json',original=fs.readFileSync(source),old=JSON.parse(original);
if(old.modelId!=='deepseek-flash'||typeof old.modelKey!=='string'||old.providerCallLimit<8)throw Error('LOCAL_MODEL_SOURCE_REQUIRED');
const id=resumed?.labId?.slice('qq_context_live_'.length)??crypto.randomBytes(16).toString('hex'),name='right-qq-context-'+id.slice(0,12),labId='qq_context_live_'+id,network=name+'-net',volume=name+'-data';
if(!/^[a-f0-9]{32}$/.test(id))throw Error('LAB_ID_REQUIRED');
const privateDir=path.join(out,'private');fs.mkdirSync(path.join(privateDir,'gateway-data'),{recursive:true,mode:0o700});
const password=resumed?new URL(resumed.databaseUrl).password:crypto.randomBytes(24).toString('hex'),secret=resumed?.secret??crypto.randomBytes(32).toString('hex'),accessToken=crypto.randomBytes(32).toString('hex'),gatewayToken=crypto.randomBytes(32).toString('hex'),browserToken=resumed?.browserToken??crypto.randomBytes(32).toString('hex'),testActionToken=crypto.randomBytes(32).toString('hex');
const marker='本地引用验收20261129-'+id.slice(0,6),apiDb='qa_ledger_test_'+id,qqDb='mooyu_qq_local_live_'+id;
const containers={database:name+'-postgres',api:name+'-api',worker:name+'-worker',gateway:name+'-napcat'},label='right.qq.context-live';
const nodeImage='sha256:0bd01de2df9ebae386cd5636f2a2f4282e2250bb917ed88fda90c4ab65a89459',pgImage='sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe',gatewayImage='sha256:7448b7d8f917f76676dc67d864c2183b030be4a0fe05646d5c106527d6dd4274';
const docker=(argv,optional=false)=>{const r=spawnSync('docker',argv,{encoding:'utf8',timeout:30000,maxBuffer:2*1024*1024,windowsHide:true});if(r.status!==0&&!optional)throw Error('LOCAL_DOCKER_'+argv[0].toUpperCase()+'_FAILED');return r;};
const created=[];const record={schemaVersion:'qq-context-live-lab-v1',labId,marker,containers,network,volume,modelId:old.modelId,callLimit:8,paperEnabled:false,productionTouched:false,oldTasksRetried:false};
const save=()=>fs.writeFileSync(path.join(out,'lab.json'),JSON.stringify(record,null,2)+'\n');
const ports=container=>{const c=JSON.parse(docker(['inspect',container]).stdout)[0];if(c.Config.Labels?.[label]!==id)throw Error('LAB_OWNER_MISMATCH');return Object.fromEntries(Object.entries(c.NetworkSettings.Ports??{}).filter(([,b])=>b?.[0]?.HostIp==='127.0.0.1').map(([p,b])=>[p,Number(b[0].HostPort)]));};
try{
 for(const image of[nodeImage,pgImage,gatewayImage])docker(['image','inspect',image]);
 if(!resume){
 fs.writeFileSync(path.join(privateDir,'api.private.json'),JSON.stringify({schemaVersion:'qq-context-live-api-v1',labId,marker,databaseUrl:`postgresql://qa_ledger_test:${password}@postgres/${apiDb}`,modelId:old.modelId,modelKey:old.modelKey,masterKey:crypto.randomBytes(32).toString('hex'),secret,browserToken,callLimit:8}),{mode:0o600});
 docker(['network','create','--label',label+'='+id,network]);docker(['volume','create','--label',label+'='+id,volume]);
 docker(['run','-d','--name',containers.database,'--label',label+'='+id,'--network',network,'--network-alias','postgres','--network-alias','qq-postgres','--memory','512m','--restart','no','--mount','type=volume,source='+volume+',target=/var/lib/postgresql/data','-e','POSTGRES_USER=qa_ledger_test','-e','POSTGRES_DB='+apiDb,'-e','POSTGRES_PASSWORD='+password,pgImage]);created.push(containers.database);
 let ready=false;for(let i=0;i<120;i++){if(docker(['exec',containers.database,'pg_isready','-h','127.0.0.1','-U','qa_ledger_test','-d',apiDb],true).status===0){ready=true;break;}await new Promise(r=>setTimeout(r,500));}if(!ready)throw Error('LOCAL_DB_NOT_READY');
 docker(['exec',containers.database,'psql','-U','qa_ledger_test','-d',apiDb,'-v','ON_ERROR_STOP=1','-c','CREATE DATABASE '+qqDb]);
 }else{ports(containers.database);ports(containers.api);}
 const mounts=['apps/api/src','apps/api/migrations','apps/qq-channel/src','scripts','packages','shared','config'].flatMap(p=>['--mount',`type=bind,source=${path.join(root,p)},target=/app/${p},readonly`]);
 const common=['--label',label+'='+id,'--network',network,'--read-only','--init','--cap-drop','ALL','--security-opt','no-new-privileges','--memory','768m','--restart','no','--tmpfs','/tmp:rw,exec,size=128m','--log-driver','json-file','--log-opt','max-size=5m','--log-opt','max-file=2','--mount',`type=bind,source=${privateDir},target=/config,readonly`,...mounts];
 if(!resume){docker(['run','-d','--name',containers.api,...common,'--network-alias','api','-p','127.0.0.1::3090','--entrypoint','node',nodeImage,'/app/scripts/qq-context-live-api.mjs']);created.push(containers.api);}
 const apiPort=ports(containers.api)['3090/tcp'];let state;
 for(let i=0;i<90;i++){try{const r=await fetch('http://127.0.0.1:'+apiPort+'/lab/state',{headers:{authorization:'Bearer '+browserToken},signal:AbortSignal.timeout(2000)});if(r.ok){state=await r.json();break;}}catch{}await new Promise(r=>setTimeout(r,1000));}if(!state?.agentId)throw Error('LOCAL_API_NOT_READY');
 record.agentId=state.agentId;record.ownerId=state.ownerId;record.apiPort=apiPort;
 const env={QQ_ACCESS_TOKEN:accessToken,QQ_DATABASE_URL:`postgresql://qa_ledger_test:${password}@qq-postgres/${qqDb}`,QQ_NAPCAT_TOKEN:gatewayToken,QQ_ADMIN_AGENT_USER_ID:state.agentId,PAPER_STUDY_ENABLED:'false',PAPER_STUDY_WORKER_ENABLED:'false',PAPER_STUDY_MODELS_ENABLED:'false',PAPER_STUDY_PUBLISH_ENABLED:'false',AGENT_PAPER_SEMANTIC_ENABLED:'false',AGENT_PAPER_RESEARCH_WORKER_ENABLED:'false'};
 fs.writeFileSync(path.join(privateDir,'worker.private.json'),JSON.stringify({schemaVersion:'qq-context-live-worker-v1',labId,marker,agentId:state.agentId,secret,testActionToken,config:{deployment:'server',enabled:true,botId:'3922489710',groupId:'905757031',allowedUsers:['495469022','52399347'],dailyCalls:100,dailyTokens:100000,userDailyCalls:100,userMinuteMessages:3,groupMinuteMessages:10},env}),{mode:0o600});
 docker(['run','-d','--name',containers.gateway,'--label',label+'='+id,'--network',network,'--network-alias','napcat','--read-only','--init','--memory','1g','--cpus','1','--ulimit','core=0','--restart','no','--cap-drop','ALL','--security-opt','no-new-privileges','--tmpfs','/tmp:rw,nosuid,size=128m','--log-driver','json-file','--log-opt','max-size=5m','--log-opt','max-file=2','--mount',`type=bind,source=${path.join(privateDir,'gateway-data')},target=/data`,'-e','QQ_WEBUI_TOKEN='+gatewayToken,'-e','NAPCAT_DISABLE_MULTI_PROCESS=0',gatewayImage]);created.push(containers.gateway);
 docker(['run','-d','--name',containers.worker,...common,'--network-alias','worker','-p','127.0.0.1::6780','-p','127.0.0.1::6790','--entrypoint','node',nodeImage,'/app/scripts/qq-context-live-worker.mjs']);created.push(containers.worker);
 record.workerPorts=ports(containers.worker);if(crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex')!==crypto.createHash('sha256').update(original).digest('hex'))throw Error('OLD_SOURCE_CHANGED');
 fs.writeFileSync(path.join(privateDir,'observer.private.json'),JSON.stringify({schemaVersion:'qq-context-live-observer-v1',labId,containers,secret,browserToken,testActionToken,ownerId:state.ownerId,agentId:state.agentId,marker,label,id}),{mode:0o600});
 save();console.log(JSON.stringify({result:'LOCAL_LIVE_QQ_CONTEXT_LAB_STARTED',directory:out,...record}));
}catch(e){record.failure=e.message;record.created=created;save();console.error(JSON.stringify({result:'LOCAL_LAB_SETUP_FAILED',code:e.message,created,productionTouched:false}));process.exitCode=1;}
