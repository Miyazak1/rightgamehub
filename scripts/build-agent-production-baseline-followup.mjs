// Generate a compact read-only supplement; never execute server commands here.
import fs from 'node:fs';import path from 'node:path';import{createHash}from'node:crypto';import{pathToFileURL}from'node:url';
import{DB_CODE}from'./agent-production-baseline-readonly.cjs';
import{ENTRY_OUTBOX_SQL}from'./agent-production-entry-window.mjs';
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function buildFollowupCode(migrations){
 if(migrations.length!==167||migrations.some((x,i)=>x[0]!==String(i+1).padStart(4,'0')||!/^[a-f0-9]{64}$/.test(x[1])))throw Error('FOLLOWUP_RELEASE_CATALOG_REQUIRED');
 const marker="if(role==='api'){";if(DB_CODE.split(marker).length!==2)throw Error('FOLLOWUP_TEMPLATE_CHANGED');
 const dbCode=DB_CODE.replace(marker,marker+"\n await read('outboxWindow',"+JSON.stringify(ENTRY_OUTBOX_SQL)+");");
 const expected={schema166:hash(migrations.slice(0,166)),schema167:hash(migrations)};
 return `const fs=require('node:fs'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const DB_CODE=${JSON.stringify(dbCode)},EXPECTED=${JSON.stringify(expected)};
const run=args=>{const r=spawnSync('docker',args,{encoding:'utf8',timeout:80000,maxBuffer:6*1024*1024});if(r.status!==0)throw Error('READ_FAILED');return r.stdout.trim();};
console.log(JSON.stringify({section:'baseline-followup',at:new Date().toISOString(),readOnly:true,crossDatabaseAtomic:false}));
for(const[role,name]of[['api','gamehub-production-api-1'],['qq','mooyu-qq-worker-1']]){
 try{const c=JSON.parse(run(['inspect',name]))[0];if(!c.State.Running)throw Error('NOT_RUNNING');
 const r=JSON.parse(run(['exec',name,'node','-e',DB_CODE,role]));if(r.results?.transaction?.[0]?.read_only!=='on')throw Error('READ_ONLY_NOT_CONFIRMED');const v=r.results;
 if(role==='api'){const catalog=v.migrations.map(x=>[x.version,x.checksum_sha256]),digest=crypto.createHash('sha256').update(JSON.stringify(catalog)).digest('hex'),outbox=v.outboxWindow?.[0]?.json_build_object;
 if(!outbox||!Number.isSafeInteger(outbox.total)||!Number.isSafeInteger(outbox.retained)||outbox.retained<0||outbox.retained>outbox.total)throw Error('OUTBOX_PROOF_MISSING');
 console.log(JSON.stringify({section:'api',readOnly:true,image:c.Image,migrations:{count:catalog.length,latest:catalog.at(-1)?.[0],matchesRelease166:digest===EXPECTED.schema166,matchesRelease167:digest===EXPECTED.schema167},outbox:{...outbox,blocking:outbox.total-outbox.retained},interactionStates:v['counts:agent_interactions'],runStates:v['counts:agent_runs'],stageStates:v['counts:agent_run_stages'],providerStates:v['counts:agent_provider_calls'],budgetStates:v['counts:agent_budget_reservations'],interactionToolGrantRows:v.capabilities.filter(x=>x.capability_key.startsWith('interaction.')),errors:r.errors}));
 }else console.log(JSON.stringify({section:'qq',readOnly:true,image:c.Image,settings:v['fingerprint:mooyu_qq.settings'],controlSettings:v['fingerprint:mooyu_qq.control_settings'],messageStates:v.messageStates,pendingLinks:v.pendingLinks,historyCounts:Object.fromEntries(Object.entries(v).filter(([key])=>key.startsWith('counts:'))),errors:r.errors}));
 }catch{console.log(JSON.stringify({section:role,readFailed:true,code:'READ_FAILED',servicesRestarted:false}));}
}
const oldLocks=['agent-cutover-files-20261122-r1','agent-cutover-files-post-paper-20261122-r1','agent-cutover-files-post-paper-20261123-r2'].map(name=>{try{const p='/www/backup/gamehub/'+name+'/state.private.json',s=fs.lstatSync(p);if(!s.isFile()||s.isSymbolicLink()||s.size>2*1024*1024)throw Error('INVALID_RECORD');const b=fs.readFileSync(p);return{name,executionLocked:JSON.parse(b).executionLocked,sha256:crypto.createHash('sha256').update(b).digest('hex')};}catch{return{name,readFailed:true};}});
console.log(JSON.stringify({section:'preservation',oldLocks,servicesRestarted:false,configurationWritten:false,oldTasksRetried:false,qqLoginOrQRRequested:false,rawMessagesOrCredentialsPrinted:false}));
`;
}
export function wrapFollowup(code,originalCommand){
 const marker='nice -n 10 "$runtime"';const index=originalCommand.indexOf(marker);if(index<0)throw Error('FOLLOWUP_RUNTIME_HEADER_MISSING');
 return originalCommand.slice(0,index)+`nice -n 10 "$runtime" <<'AGENT_BASELINE_FOLLOWUP_NODE'\n`+code+"AGENT_BASELINE_FOLLOWUP_NODE\n)\n";
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2);if(args.length!==4||args[0]!=='--manifest'||args[2]!=='--output')throw Error('FOLLOWUP_EXPLICIT_ARGUMENTS_REQUIRED');
 const root=path.resolve(import.meta.dirname,'..'),manifest=JSON.parse(fs.readFileSync(args[1]));if(manifest.schemaVersion!=='agent-production-entry-release-v1')throw Error('FOLLOWUP_RELEASE_REQUIRED');
 const command=wrapFollowup(buildFollowupCode(manifest.migrations),fs.readFileSync(path.join(root,'deploy/agent-plugins/server-agent-production-baseline-readonly-20261130.txt'),'utf8'));
 fs.writeFileSync(path.resolve(args[3]),command);console.log(JSON.stringify({result:'BASELINE_FOLLOWUP_PREPARED',output:path.resolve(args[3]),serverCommandsExecuted:false}));
}
