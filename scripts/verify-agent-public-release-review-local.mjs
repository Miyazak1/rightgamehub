// Real Docker/Compose metadata; all application processes below are isolated
// no-work fixtures. No real QQ, database, model or production endpoint is used.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {preparePublicReleaseReview} from './agent-public-release-review.mjs';
import {metadataDocker} from './agent-public-release-common.mjs';
const [imagesDirectory,out]=process.argv.slice(2).map(p=>path.resolve(p));
if(process.argv.length!==4||!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('FRESH_METADATA_REVIEW_FIXTURE_REQUIRED');
const images=JSON.parse(fs.readFileSync(path.join(imagesDirectory,'images.json')));
if(images.result!=='DEFAULT_PUBLIC_DOCKER_IMAGES_BUILT_PENDING_ACCEPTANCE')throw Error('PUBLIC_DEFAULT_FIXTURE_IMAGES_REQUIRED');
const project='public-review-'+randomBytes(7).toString('hex'),label='codex.public-release.review',command=(args,options={})=>{
 const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024**2,...options});
 if(r.status!==0)throw Object.assign(Error('OWNED_REVIEW_FIXTURE_COMMAND_FAILED'),{operation:args[0]});return r.stdout.trim();
};
const inventory=()=>{const ids=command(['ps','-aq']).split(/\r?\n/).filter(Boolean);return ids.length?JSON.parse(command(['inspect',...ids])).map(c=>({id:c.Id,startedAt:c.State.StartedAt,restarts:c.RestartCount,running:c.State.Running})).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory();fs.mkdirSync(out,{recursive:true});
const directories=['agent-downloads','desktop-downloads'].map(name=>{const directory=path.join(out,name);fs.mkdirSync(directory);return directory;});
const secret=path.join(out,'channel-fixture.private'),caddy=path.join(out,'Caddyfile.fixture'),composeFile=path.join(out,'compose.fixture.json');
fs.writeFileSync(secret,randomBytes(32),{mode:0o600});fs.writeFileSync(caddy,'{\n auto_https off\n admin off\n}\n:8080 {\n respond "metadata fixture"\n}\n');
const agent='00000000-0000-4000-8000-000000000001',key=randomBytes(32).toString('hex');
const keep=['node','-e','setInterval(()=>{},1000)'],bind=(source,target)=>({type:'bind',source,target,read_only:true});
const names=Object.fromEntries(['api','executor','qq','web','gateway','db_api','db_qq','scheduler','closed_one','closed_two'].map(role=>[role,project+'-'+role]));
const node=(role,env={},volumes=[])=>({image:images.images.api.id,container_name:names[role],command:keep,environment:env,volumes,
 labels:{[label]:project},networks:['fixture'],restart:'no',read_only:true,mem_limit:'64m'});
const apiEnv={DATABASE_URL:'postgresql://fixture@db_api/app',EXISTING_LITERAL:'fixture$$VALUE$${NOT_AN_INPUT}',AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:agent,
 AGENT_SECRET_ENCRYPTION_KEY:key,QQ_ADMIN_SECRET_FILE:'/run/channel-fixture'};
const services={
 api:node('api',apiEnv,[bind(secret,'/run/channel-fixture')]),
 executor:{...node('executor',apiEnv),command:[...keep,'apps/api/src/agent-interaction-worker-cli.mjs']},
 qq:{...node('qq',{QQ_DATABASE_URL:'postgresql://fixture@db_qq/qq',QQ_ADMIN_AGENT_USER_ID:agent,QQ_ADMIN_SECRET_FILE:'/run/channel-fixture'},[bind(secret,'/run/channel-fixture')]),image:images.images.qq.id},
 web:{...node('web',{},[bind(directories[0],'/srv/agent-downloads'),bind(directories[1],'/srv/desktop-downloads'),bind(caddy,'/fixture/Caddyfile')]),image:images.images.web.id,
   command:['caddy','run','--config','/fixture/Caddyfile','--adapter','caddyfile'],mem_limit:'128m'},
 gateway:node('gateway',{},[{type:'volume',source:'login',target:'/data'}]),db_api:node('db_api'),db_qq:node('db_qq'),
 scheduler:{...node('scheduler'),command:[...keep,'apps/api/src/agent-blog-public-schedule-worker-cli.mjs']},
 closed_one:{...node('closed_one'),command:['node','-e','process.exit(0)']},closed_two:{...node('closed_two'),command:['node','-e','process.exit(0)']},
};
const oldLocks=Array.from({length:3},(_,i)=>{const file=path.join(out,'retained-fixture-lock-'+i+'.json');fs.writeFileSync(file,JSON.stringify({executionLocked:true,fixture:i}),{mode:0o600});return file;});
let result,failure,lastMetadataRead=null,metadataReads=0;
try{
 // Explicit small subnet avoids Docker Desktop's exhausted default address pool.
 const existing=command(['network','ls','-q']).split(/\r?\n/).filter(Boolean),used=existing.length?JSON.parse(command(['network','inspect',...existing])).flatMap(n=>n.IPAM?.Config??[]).map(c=>c.Subnet):[];
 const subnet=Array.from({length:10},(_,i)=>'10.253.'+(243+i)+'.0/28').find(value=>!used.includes(value));if(!subnet)throw Error('NEW_REVIEW_FIXTURE_SUBNET_REQUIRED');
 const compose={services,networks:{fixture:{name:project+'-network',driver_opts:{'com.docker.network.bridge.enable_ip_masquerade':'false'},labels:{[label]:project},ipam:{config:[{subnet}]}}},volumes:{login:{name:project+'-login',labels:{[label]:project}}}};
 fs.writeFileSync(composeFile,JSON.stringify(compose,null,2)+'\n',{mode:0o600});
 command(['compose','-p',project,'-f',composeFile,'up','-d','--no-build','--pull','never']);
 for(let i=0;i<40;i++){const closed=JSON.parse(command(['inspect',names.closed_one,names.closed_two]));if(closed.every(c=>!c.State.Running&&c.State.ExitCode===0))break;if(i===39)throw Error('OWNED_CLOSED_FIXTURE_NOT_STOPPED');await new Promise(r=>setTimeout(r,100));}
 const spec={schemaVersion:'agent-public-production-spec-v1',roles:{api:names.api,executor:names.executor,qq:names.qq,web:names.web},
  writers:[names.api,names.executor,names.qq,names.scheduler],databases:{api:names.db_api,qq:names.db_qq},gateway:names.gateway,
  loginVolume:project+'-login',oldLocks,closedServices:[names.closed_one,names.closed_two]};
 const manifest={schemaVersion:'agent-public-production-release-v1',stream:'agent-common-v1',privateDomainImplementationIncluded:false,images:images.images};
 result=preparePublicReleaseReview({spec,manifest,record:path.join(out,'review'),run:(args,options)=>{
  lastMetadataRead={index:++metadataReads,kind:args[0]==='compose'?'compose-config':args.slice(0,args[0]==='image'?2:1).join('-')};
  return metadataDocker(args,options);
 }});
 if(!result.executionLocked||result.commandsGenerated||!result.databaseReadsPending)throw Error('METADATA_ONLY_REVIEW_REQUIRED');
}catch(error){failure=error;}
finally{
 // Remove only this fresh labelled fixture; old evidence and services are kept.
 const ids=command(['ps','-aq','--filter','label='+label+'='+project]).split(/\r?\n/).filter(Boolean);
 for(const id of ids){const c=JSON.parse(command(['inspect',id]))[0];if(c.Config.Labels?.[label]!==project||!Object.values(names).includes(c.Name.replace(/^\//,'')))throw Error('OWNED_REVIEW_CONTAINER_REQUIRED');command(['rm','-f',id]);}
 const networks=command(['network','ls','-q','--filter','label='+label+'='+project]).split(/\r?\n/).filter(Boolean);
 for(const id of networks){const n=JSON.parse(command(['network','inspect',id]))[0];if(n.Labels?.[label]!==project||n.Name!==project+'-network')throw Error('OWNED_REVIEW_NETWORK_REQUIRED');command(['network','rm',id]);}
 const volumes=command(['volume','ls','-q','--filter','label='+label+'='+project]).split(/\r?\n/).filter(Boolean);
 for(const id of volumes){const v=JSON.parse(command(['volume','inspect',id]))[0];if(v.Labels?.[label]!==project||v.Name!==project+'-login')throw Error('OWNED_REVIEW_VOLUME_REQUIRED');command(['volume','rm',id]);}
}
const after=inventory();if(JSON.stringify(before)!==JSON.stringify(after))throw Error('EXISTING_SERVICE_CHANGED');
const acceptance={result:failure?'PUBLIC_RELEASE_REAL_METADATA_REVIEW_REQUIRED':'PUBLIC_RELEASE_REAL_METADATA_LOCAL_ACCEPTED',code:failure?.code??(failure?'FIXTURE_OR_REVIEW_FAILED':null),
 lastMetadataRead,
 receipt:result??null,fixtureImages:images.images,realDockerAndCompose:true,simulatedApplicationProcesses:true,realDatabaseUsed:false,
 realQQLoginUsed:false,realModelCalls:0,executionCommandsGenerated:false,oldTasksRetried:false,existingServicesChanged:false,onlineTouched:false,
 fixturesRemoved:true,readyToMerge:false,readyToDeploy:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(acceptance,null,2)+'\n');console.log(JSON.stringify({result:acceptance.result,code:acceptance.code}));
if(failure)process.exitCode=1;
