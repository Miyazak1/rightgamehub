import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {dumpFingerprint,compareDumps} from '../../scripts/agent-public-logical-restore.mjs';
import {socketTuple,killFilter,observeReconnect} from '../../scripts/agent-public-transport-observation.mjs';

test('full dump comparison preserves duplicate rows, data, sequence state, ACL and DDL',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'recovery-proof-'));
  const sql="-- PostgreSQL database dump\n\\restrict abc123\nCREATE TABLE public.t (id integer);\nCOPY public.t (id) FROM stdin;\n1\n2\n1\n\\.\nSELECT pg_catalog.setval('public.t_id_seq', 9, true);\nGRANT SELECT ON public.t TO reader;\n\\unrestrict abc123\n";
  const fp=async(name,text)=>{const f=path.join(dir,name);fs.writeFileSync(f,text);return dumpFingerprint(f);};
  try {
    const a=await fp('a.sql',sql),b=await fp('b.sql',sql.replace('1\n2\n1','2\n1\n1').replaceAll('abc123','z987'));
    assert.equal(compareDumps(a,b),true);
    for(const changed of [sql.replace('1\n2\n1','1\n2'),sql.replace('2\n1','3\n1'),sql.replace('9, true','8, true'),sql.replace('SELECT ON','ALL ON'),sql.replace('integer','text')])
      assert.equal(compareDumps(a,await fp('changed.sql',changed)),false);
    await assert.rejects(fp('bad.sql',sql.split('\\.')[0]),/TRUNCATED_COPY_DATA/);
  }finally { const relative=path.relative(fs.realpathSync(os.tmpdir()),fs.realpathSync(dir));assert(relative&&!path.isAbsolute(relative)&&!relative.startsWith('..'));fs.rmSync(dir,{recursive:true,force:true}); }
});

test('public recovery reads pinned historical records without executing their code and retains all live guards',{
  skip:process.env.AGENT_PUBLIC_RECOVERY_CONTEXT_FIXTURE!=='1',
},async()=>{
  assert.equal(process.platform,'linux');assert.equal(process.getuid(),0);
  assert.equal(fs.readFileSync('/run/agent-public-recovery-context-fixture','utf8'),'isolated-no-host-mounts');
  const {context,identity}=await import('../../scripts/agent-recovery-drill-common.mjs');
  const {fingerprint}=await import('../../scripts/agent-public-historical-compose-context-contracts.mjs');
  const {PAPER_KEYS}=await import('../../scripts/agent-public-historical-shared-entry-contracts.mjs');
  const base='/www/backup/gamehub',review=base+'/agent-unified-review-20261202-Ab12cd',release=base+'/agent-unified-20261202-r2-Ab12cd34',record=review+'/plan';
  assert.equal(fs.existsSync(review),false);assert.equal(fs.existsSync(release),false);
  fs.mkdirSync(record,{recursive:true,mode:0o700});fs.mkdirSync(release+'/scripts',{recursive:true,mode:0o700});
  const sha=b=>createHash('sha256').update(b).digest('hex'),json=(p,v)=>fs.writeFileSync(p,JSON.stringify(v),{mode:0o600}),fileHash=p=>sha(fs.readFileSync(p));
  // Either old module would fail immediately if the host reader imported it.
  const oldTools=['agent-server-cutover.mjs','agent-production-entry-window.mjs'].map(n=>release+'/scripts/'+n);
  for(const p of oldTools)fs.writeFileSync(p,"throw Error('HISTORICAL_RELEASE_CODE_EXECUTED');\n",{mode:0o600});
  const lock=record+'/retained-old-lock.json';json(lock,{executionLocked:true,history:['retained']});
  const targetImage='sha256:'+'a'.repeat(64),names=['gamehub-production-api-1','gamehub-production-agent-interactions-1','gamehub-production-web-1','mooyu-qq-worker-1','mooyu-qq-napcat-1','gamehub-production-postgres-1','mooyu-qq-postgres-1','protected-service'];
  const containers=Object.fromEntries(names.map((n,i)=>[n,{Id:String(i+1).padStart(64,'0'),Name:'/'+n,Image:targetImage,State:{Running:true,StartedAt:'2026-12-01T00:00:00Z',Restarting:false},RestartCount:0,Config:{Env:[...PAPER_KEYS.map(k=>k+'=false'),'AGENT_BANTER_ENABLED=false','QQ_AGENT_BANTER_ENABLED=false'],Entrypoint:['node'],Cmd:['fixture'],Labels:{}},HostConfig:{RestartPolicy:{Name:'no'}},Mounts:[],NetworkSettings:{Networks:{}}}]));
  const roleNames={api:names[0],executor:names[1],web:names[2],qq:names[3]},roles=Object.entries(roleNames).map(([role,container])=>({role,container,alternatives:[fingerprint(containers[container])]})),p=containers['protected-service'];
  const manifest=release+'/release-manifest.json';json(manifest,{images:{api:{id:targetImage},qq:{id:targetImage},web:{id:targetImage}}});
  const state={manifestPath:manifest,manifestSha256:fileHash(manifest),hostToolHashes:Object.fromEntries(oldTools.map(p=>[p,fileHash(p)])),sourceFileHashes:{},locks:[{file:lock,sha256:fileHash(lock)}],roles,protectedRoles:[{container:'protected-service',id:p.Id,startedAt:p.State.StartedAt,running:true,fingerprint:fingerprint(p)}],spec:{databases:{api:{container:names[5],database:'gamehub',user:'fixture'},qq:{container:names[6],database:'mooyu_qq_local_server',user:'fixture'}}}};
  json(record+'/state.private.json',state);
  const report=review+'/preparation-report.json';json(report,{reviewDirectory:review,releaseDirectory:release,nodeSha256:fileHash(process.execPath)});
  const fixtureRoot=fs.mkdtempSync(path.join(os.tmpdir(),'public-recovery-context-')),data=fixtureRoot+'/docker-data.json',log=fixtureRoot+'/docker-read.log',docker=fixtureRoot+'/docker';
  const values={containers,configuration:'authority-unchanged',outbox:{total:1,retained:1},active:0,upcoming:0};json(data,values);
  const body=`#!${process.execPath}\nconst fs=require('fs'),a=process.argv.slice(2),v=JSON.parse(fs.readFileSync(${JSON.stringify(data)}));fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(a)+'\\n');if(a[0]==='inspect'&&a.length===2){if(!v.containers[a[1]])throw Error('UNKNOWN_CONTAINER');console.log(JSON.stringify([v.containers[a[1]]]));}else if(a[0]==='exec'&&a.includes('psql')&&a.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=10000 -c lock_timeout=1000')&&a.at(-2)==='-c'){const s=a.at(-1);if(!/^SELECT\\b/i.test(s)||/;|\\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|COPY|CALL)\\b/i.test(s))throw Error('MUTATION_REFUSED');console.log(s.includes('SELECT md5(')?v.configuration:s.includes('SELECT to_regclass(')?'t':s.includes('SELECT json_build_object(')?JSON.stringify(v.outbox):s.includes('FROM agent_schedules WHERE enabled')?v.upcoming:v.active);}else throw Error('NON_READONLY_COMMAND');\n`;
  fs.writeFileSync(docker,body,{mode:0o700});const originalPath=process.env.PATH;process.env.PATH=fixtureRoot+':'+originalPath;
  const hashes=Object.fromEntries([report,record+'/state.private.json',manifest,lock,...oldTools].map(p=>[p,fileHash(p)]));
  try{
    const result=await context(report,{completedReadOnlyWork:true}).catch(e=>{assert.fail(JSON.stringify({code:e.message,operation:e.operationFailure,fixtureCalls:fs.existsSync(log)?fs.readFileSync(log,'utf8'):null}));});result.assertPreserved();result.assertIdle();
    assert.deepEqual(result.containers.map(c=>c.hash),Object.keys(containers).sort().map(n=>identity(containers[n])));
    assert.deepEqual(Object.fromEntries(Object.keys(hashes).map(p=>[p,fileHash(p)])),hashes);
    const calls=fs.readFileSync(log,'utf8').trim().split('\n').map(s=>JSON.parse(s)),sql=calls.filter(a=>a.includes('psql')).map(a=>a.at(-1));
    const touched=[...new Set(sql.flatMap(s=>[...s.matchAll(/\b(?:FROM|JOIN)\s+([a-z_][a-z0-9_.]*)/gi)].map(m=>m[1])))].sort();
    assert.deepEqual(touched,['agent_blog_automation_settings','agent_blog_public_requests','agent_blog_runs','agent_budget_reservations','agent_capability_grants','agent_channel_participants','agent_interactions','agent_policy_profiles','agent_provider_calls','agent_run_actions','agent_run_stages','agent_runs','agent_runtime_outbox','agent_schedule_fires','agent_schedules','agent_tool_artifacts','agent_tool_calls','agent_tool_contracts','agent_workflow_definitions','mooyu_qq.agent_image_pages','mooyu_qq.agent_links','mooyu_qq.control_settings','mooyu_qq.messages'].sort());
    assert(sql.some(s=>s.includes('FROM agent_runtime_outbox')));assert(sql.some(s=>s.includes('FROM agent_schedules WHERE enabled')));
    const revise=change=>{const changed=structuredClone(values);change(changed);json(data,changed);};
    revise(v=>v.configuration='changed');assert.throws(result.assertPreserved,/AUTHORITY_OR_DEFINITION_CHANGED/);
    revise(v=>v.containers[names[4]].State.StartedAt='changed');assert.throws(result.assertPreserved,/PRODUCTION_CONTAINER_CHANGED/);
    revise(v=>v.active=1);assert.throws(result.assertIdle,/ACTIVE_OR_UNCERTAIN_WORK_NO_RETRY/);
    revise(v=>v.outbox={total:2,retained:1});assert.throws(result.assertIdle,/ACTIVE_OR_UNCERTAIN_WORK_NO_RETRY/);
    revise(v=>v.upcoming=1);assert.throws(result.assertIdle,/SCHEDULE_WINDOW_TOO_CLOSE/);json(data,values);
    const before=fs.readFileSync(lock);fs.writeFileSync(lock,'changed');assert.throws(result.assertPreserved,/OLD_LOCK_CHANGED/);fs.writeFileSync(lock,before);
    const oldSource=fs.readFileSync(oldTools[0]);fs.writeFileSync(oldTools[0],'changed');await assert.rejects(context(report),/ORIGINAL_SOURCE_CHANGED/);fs.writeFileSync(oldTools[0],oldSource);
    revise(v=>v.containers[names[0]].Config.Env.push('PAPER_STUDY_ENABLED=true'));await assert.rejects(context(report),/CURRENT_RELEASE_IDENTITY_MISMATCH/);
    const changed=JSON.parse(fs.readFileSync(data)),approved=structuredClone(state);approved.roles[0].alternatives.push(fingerprint(changed.containers[names[0]]));json(record+'/state.private.json',approved);
    await assert.rejects(context(report),/CLOSED_FEATURE_FLAGS_REQUIRED/);json(record+'/state.private.json',state);json(data,values);
    await assert.rejects(context('/unreviewed/preparation-report.json'),/EXACT_PREPARATION_REPORT_REQUIRED/);
    assert.deepEqual(Object.fromEntries(Object.keys(hashes).map(p=>[p,fileHash(p)])),hashes);
  }finally{process.env.PATH=originalPath;}
});
test('socket reset selector requires one exact peer and both port numbers',()=>{
  const endpoints={localIP:'172.19.0.3',peerIP:'172.19.0.2'};
  const t=socketTuple('0 0 172.19.0.3:6700 172.19.0.2:38543',endpoints);
  assert.deepEqual(killFilter(t),['-4','-K','state','established','src','172.19.0.3','sport','=',':6700','dst','172.19.0.2','dport','=',':38543']);
  for(const raw of ['', '0 0 172.19.0.3:6700 172.19.0.5:38543','0 0 172.19.0.3:6780 172.19.0.2:38543','0 0 [::1]:6700 [::1]:38543','0 0 172.19.0.3:6700 172.19.0.2:38543\n0 0 172.19.0.3:6700 172.19.0.2:38544'])
    assert.throws(()=>socketTuple(raw,endpoints));
  assert.throws(()=>killFilter({...t,peerIP:'0.0.0.0;true'}));
});
test('reconnect requires a new tuple and three new healthy snapshots, timeout never retries a fault',async()=>{
  let now=100000,reads=0;
  const initial={localIP:'172.19.0.3',localPort:6700,peerIP:'172.19.0.2',peerPort:38543};
  const readSample=()=>({binding:{botId:'3922489710'},groupId:'905757031',paperEnabled:false,
    runtime:{snapshotVersion:2,available:true,loggedIn:true,coreReady:true,accountMatches:true,groupReady:true,connected:true,observation:'fresh',restartRequired:false,verifiedAt:new Date(now).toISOString()}});
  const expectedBinding={botId:'3922489710',groupId:'905757031'};
  const r=await observeReconnect({initial,expectedBinding,faultAt:now,now:()=>now,sleep:async()=>{now+=1000;},readTuple:()=>({...initial,peerPort:++reads>2?38544:38543}),readSample});
  assert.equal(r.freshHealthySnapshots,3);assert.ok(r.reconnectedMilliseconds>=2000);
  const faultAt=now;
  await assert.rejects(observeReconnect({initial,expectedBinding,faultAt,now:()=>now,sleep:async()=>{now+=1000;},timeout:4000,readTuple:()=>initial,readSample}),/AUTOMATIC_RECONNECT_NOT_PROVEN_NO_RETRY/);
});
