import fs from 'node:fs';import path from 'node:path';import {randomBytes,createHash}from'node:crypto';import{spawnSync}from'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),args=process.argv.slice(2);
if(args.length!==4||args[0]!=='--source'||args[2]!=='--out-dir')throw Error('EXPLICIT_SOURCE_AND_NEW_OUTPUT_REQUIRED');
const source=path.resolve(args[1]),out=path.resolve(args[3]),privateBase=path.resolve('E:/CODE/Right/private-deployments');
if(!source.startsWith(privateBase+path.sep)||fs.existsSync(out))throw Error('LOCAL_PRIVATE_SOURCE_AND_NEW_OUTPUT_REQUIRED');
const raw=fs.readFileSync(source),s=JSON.parse(raw),sha=b=>createHash('sha256').update(b).digest('hex');
if(s.schemaVersion!=='agent-interaction-lab-v1'||s.modelId!=='deepseek-flash'||typeof s.modelKey!=='string'||s.modelKey.length<16||s.providerCallLimit<3)throw Error('LOCAL_LIVE_MODEL_CONFIG_REQUIRED');
fs.mkdirSync(path.join(out,'private'),{recursive:true,mode:0o700});
const modelFile=path.join(out,'private/model.private.json'),limit=Math.min(6,s.providerCallLimit);
fs.writeFileSync(modelFile,JSON.stringify({schemaVersion:'agent-context-live-model-v1',modelId:s.modelId,modelKey:s.modelKey,masterKey:randomBytes(32).toString('hex'),callLimit:limit}),{mode:0o600});
const id=randomBytes(16).toString('hex'),name='agent-real-model-'+id,dbName='qa_ledger_test_'+id,network=name+'-net',password=randomBytes(24).toString('hex');
const nodeImage='sha256:0bd01de2df9ebae386cd5636f2a2f4282e2250bb917ed88fda90c4ab65a89459',pgImage='sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe';
let created=false,netCreated=false;
function run(argv,{optional=false,...options}={}){const r=spawnSync('docker',argv,{encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024,windowsHide:true,...options});if((r.error||r.status!==0)&&!optional)throw Error('LOCAL_DOCKER_'+argv[0].toUpperCase()+'_FAILED');return r;}
try{
 for(const image of [nodeImage,pgImage])run(['image','inspect',image]);
 run(['network','create','--label','right.real-model.owner='+id,network]);netCreated=true;
 run(['run','-d','--name',name,'--label','right.real-model.owner='+id,'--network',network,'--memory','512m','--tmpfs','/var/lib/postgresql/data:rw','--env','POSTGRES_USER=qa_ledger_test','--env','POSTGRES_DB='+dbName,'--env','POSTGRES_PASSWORD='+password,pgImage]);created=true;
 let ready=false;for(let i=0;i<30;i++){if(run(['exec',name,'pg_isready','-U','qa_ledger_test','-d',dbName],{optional:true}).status===0){ready=true;break;}await new Promise(r=>setTimeout(r,1000));}if(!ready)throw Error('LOCAL_DB_NOT_READY');
 const mounts=['apps/api/src','apps/api/migrations','tests','scripts','packages','shared','config'].flatMap(p=>['--mount',`type=bind,source=${path.join(root,p)},target=/app/${p},readonly`]);
 const r=run(['run','--rm','--name',name+'-test','--label','right.real-model.owner='+id,'--network','container:'+name,'--memory','1g','--workdir','/app',...mounts,
  '--mount',`type=bind,source=${modelFile},target=/config/model.private.json,readonly`,'--env','QA_LEDGER_TEST_ISOLATED=1','--env',`QA_LEDGER_TEST_URL=postgresql://qa_ledger_test:${password}@127.0.0.1:5432/${dbName}`,
  '--env','AGENT_CONTEXT_LIVE_MODEL=1','--env','AGENT_CONTEXT_MODEL_FILE=/config/model.private.json','--entrypoint','node',nodeImage,'--test','tests/platform/agent-channel-real-model.test.cjs'],{optional:true,timeout:210000});
 fs.writeFileSync(path.join(out,'tests.tap'),r.stdout??'');fs.writeFileSync(path.join(out,'tests.stderr.txt'),r.stderr??'');
 const dumpFile=path.join(out,'private/acceptance-db.dump'),fd=fs.openSync(dumpFile,'wx',0o600);try{run(['exec',name,'pg_dump','-U','qa_ledger_test','-d',dbName,'-Fc'],{encoding:null,stdio:['ignore',fd,'pipe']});}finally{fs.closeSync(fd);}
 if(r.error||r.status!==0){process.stdout.write((r.stdout??'').slice(-6000));throw Error('REAL_MODEL_ACCEPTANCE_FAILED');}
 const line=r.stdout.split('\n').find(x=>x.startsWith('# {"result":"AGENT_CONTEXT_REAL_MODEL_ACCEPTED"'));if(!line||!/^# skipped 0$/m.test(r.stdout))throw Error('REAL_MODEL_PROOF_REQUIRED');
 if(sha(fs.readFileSync(source))!==sha(raw))throw Error('OLD_MODEL_SESSION_CHANGED');
 const proof={...JSON.parse(line.slice(2)),sourceSessionUnchanged:true,oldBudgetCountersReset:false,apiKeyPrinted:false,realQQLoginAttempted:false,
  pricingSource:'https://api-docs.deepseek.com/quick_start/pricing/',pricingValuation:'peak-no-cache-upper-bound-not-invoice',at:new Date().toISOString()};
 fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({result:proof.result,model:proof.requestedModel,realProviderCalls:proof.realProviderCalls,citedSourceMatched:proof.citedSourceMatched,recentDistractorRejected:proof.recentDistractorRejected,outputDirectory:out}));
}catch(e){fs.writeFileSync(path.join(out,'failure.json'),JSON.stringify({code:e.message,realQQLoginAttempted:false,productionTouched:false}));throw e;}
finally{
 if(created){for(const target of [name+'-test',name]){const p=run(['inspect',target,'--format','{{index .Config.Labels "right.real-model.owner"}}'],{optional:true});if(p.status===0){if(p.stdout.trim()!==id)throw Error('LOCAL_OWNER_MISMATCH');run(['rm','--force',target]);}}}
 if(netCreated){const p=run(['network','inspect',network,'--format','{{index .Labels "right.real-model.owner"}}']);if(p.stdout.trim()!==id)throw Error('LOCAL_NETWORK_OWNER_MISMATCH');run(['network','rm',network]);}
}
