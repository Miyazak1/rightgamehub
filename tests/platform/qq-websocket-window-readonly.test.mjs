import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {collectWSWindow,wsWindowReadonlyCommand} from '../../scripts/agent-public-historical-readonly-window-contracts.mjs';
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';
import {collectWSWindow as currentCollector,wsWindowReadonlyCommand as currentCommand} from '../../scripts/qq-websocket-window-readonly.mjs';
import {wsOutboxReadonlyCommand as currentOutboxCommand,outboxClassificationSQL as currentClassificationSQL,collectOutboxClassification as currentClassification,CURRENT_OUTBOX_CLASSIFICATION_SQL} from '../../scripts/qq-websocket-outbox-readonly.mjs';
import {outboxClassificationSQL,collectOutboxClassification,OUTBOX_WINDOW_SQL} from '../../scripts/agent-public-historical-outbox-classification.mjs';
import {PUBLIC_READONLY_SOURCE_FILES} from '../../scripts/agent-public-readonly-command.mjs';
test('window diagnosis identifies blocking ledgers without modifying or echoing content',()=>{
 const calls=[],out=[],r={exists:()=>true,sql:(db,q)=>{calls.push(q);assert(q.startsWith('SELECT '));assert(!/\b(?:UPDATE|INSERT|DELETE|ALTER|CREATE|DROP)\b/i.test(q));if(q.includes("'retainedCompleted'"))return '{"total":2,"retainedCompleted":2}';if(q.includes('json_agg(s)')){assert(!q.includes('input_text'));assert(!q.includes('reply'));return '[{"item":{"id":"fixture","state":"uncertain","createdAt":"2026-11-20T00:00:00Z"}}]';}return q.includes('FROM agent_runs ')?'1':'0';}};
 const result=collectWSWindow(r,{api:{},qq:{}},v=>out.push(JSON.parse(v)));assert.deepEqual(result.blocking,[{database:'api',table:'agent_runs',count:1}]);assert.equal(result.tasksRetried,false);assert.equal(result.locksModified,false);assert.equal(out.find(v=>v.table==='agent_runtime_outbox').blocking,0);assert(calls.length>10);
});

test('current window and outbox commands pin only their public read-only closure and preserve collector identity',()=>{
 assert.equal(currentCollector,collectWSWindow);
 assert.equal(currentClassificationSQL,outboxClassificationSQL);assert.equal(currentClassification,collectOutboxClassification);assert.equal(CURRENT_OUTBOX_CLASSIFICATION_SQL,outboxClassificationSQL(OUTBOX_WINDOW_SQL));
 for(const body of [currentCommand(),currentOutboxCommand()]){
  const bash=process.platform==='win32'?'C:/Program Files/Git/bin/bash.exe':'bash';assert.equal(spawnSync(bash,['-n'],{input:body,encoding:'utf8'}).status,0);
  const script=body.split("<<'NODE'\n")[1].split('\nNODE\n')[0];assert.equal(spawnSync(process.execPath,['--input-type=module','--check'],{input:script,encoding:'utf8'}).status,0);
  assert(body.includes('PUBLIC_AGENT_RELEASE_ROOT'));assert(body.includes('sha256sum --check SHA256SUMS'));assert(body.includes('READONLY_PUBLIC_SOURCE_CHANGED'));assert(!body.includes('20261127-r1'));assert(!body.includes('agent-server-cutover.mjs'));
  const hashes=JSON.parse(body.match(/PUBLIC_AGENT_READONLY_INPUTS='([^']+)'/)[1]);assert.equal(Object.keys(hashes).length,6);
  for(const [name,hash]of Object.entries(hashes)){const text=fs.readFileSync(path.resolve(import.meta.dirname,'../../scripts',name),'utf8').replace(/\r\n?/g,'\n');assert.equal(createHash('sha256').update(text).digest('hex'),hash);}
 }
 assert(currentCommand().includes("PUBLIC_AGENT_READONLY_VIEW='window'"));assert(currentOutboxCommand().includes("PUBLIC_AGENT_READONLY_VIEW='outbox'"));
});

test('current command generation rejects unknown options and execution-like views',()=>{
 for(const value of [null,[],{view:'apply'},{view:'outbox',run:()=>{}},{view:'window;stop'},{root:'/unreviewed'}])assert.throws(()=>currentCommand(value),/EXACT_READONLY_VIEW_REQUIRED/);
});

test('generated current commands execute with private synthetic records and refuse changed sources before any Docker read',{
 skip:process.env.AGENT_PUBLIC_WS_READONLY_FIXTURE!=='1',
},()=>{
 assert.equal(process.platform,'linux');assert.equal(process.getuid(),0);assert.equal(fs.readFileSync('/run/agent-public-ws-readonly-fixture','utf8'),'isolated-no-host-mounts');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'public-ws-readonly-')),release=dir+'/release',scripts=release+'/scripts',bin=dir+'/bin',data=dir+'/data.json',log=dir+'/docker.log';fs.mkdirSync(scripts,{recursive:true,mode:0o700});fs.mkdirSync(bin,{mode:0o700});
 const names=PUBLIC_READONLY_SOURCE_FILES.window,sha=b=>createHash('sha256').update(b).digest('hex');
 for(const name of names)fs.writeFileSync(scripts+'/'+name,fs.readFileSync(path.resolve(import.meta.dirname,'../../scripts',name)),{mode:0o600});
 const manifest=()=>fs.writeFileSync(release+'/SHA256SUMS',names.map(n=>sha(fs.readFileSync(scripts+'/'+n))+'  scripts/'+n).join('\n')+'\n',{mode:0o600});manifest();
 const mock=`#!${process.execPath}\nconst fs=require('fs'),a=process.argv.slice(2),v=JSON.parse(fs.readFileSync(${JSON.stringify(data)}));fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(a)+'\\n');if(a[0]==='inspect'&&a.length===2){const key=a[1]==='gamehub-production-api-1'?'DATABASE_URL':a[1]==='mooyu-qq-worker-1'?'QQ_DATABASE_URL':null;if(!key)throw Error('UNKNOWN_CONTAINER');const value=(v.badProtocol?'https':'postgresql')+'://fixture:do-not-print-private@postgres/fixture';console.log(JSON.stringify([{Config:{Env:[key+'='+value,...(v.duplicate?[key+'='+value]:[])]}}]));}else if(a[0]==='exec'&&a.includes('psql')&&a.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000')&&a.at(-2)==='-c'){const s=a.at(-1);if(!/^SELECT\\b/.test(s)||/;|\\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|ANALYZE|SET|RESET)\\b/i.test(s))throw Error('MUTATING_COMMAND');if(v.sqlFailure)throw Error('do-not-print-private');console.log(s.includes('SELECT CASE WHEN to_regclass(')?(v.missing&&s.includes(\"'agent_runs'\")?'0':'1'):s.includes(\"'classificationGroups'\")?JSON.stringify({total:2,retainedCompleted:1,blocking:1,classificationGroups:2,groupsTruncated:false,groups:[{count:1,legacyRetained:false},{count:1,legacyRetained:true}]}):s.includes(\"'retainedCompleted'\")?JSON.stringify({total:2,retainedCompleted:2}):s.includes('json_agg(s)')?'[]':s.includes('FROM agent_runs ')?'1':'0');}else throw Error('NON_READONLY_COMMAND');\n`;
 fs.writeFileSync(bin+'/docker',mock,{mode:0o700});const env={...process.env,PUBLIC_AGENT_RELEASE_ROOT:release,PUBLIC_AGENT_NODE:process.execPath,PATH:bin+':'+process.env.PATH},window=currentCommand(),outbox=currentOutboxCommand(),baseline=Object.fromEntries(names.map(n=>[n,sha(fs.readFileSync(scripts+'/'+n))]));
 const run=(command,values={})=>{fs.writeFileSync(data,JSON.stringify(values));fs.writeFileSync(log,'');const r=spawnSync('bash',['-s'],{input:command,env,encoding:'utf8',timeout:20000,maxBuffer:2*1024**2});assert(!String(r.stdout).includes('do-not-print-private'));assert(!String(r.stderr).includes('do-not-print-private'));return{...r,rows:(r.stdout??'').split('\n').filter(s=>s.startsWith('{')).map(s=>JSON.parse(s)),calls:fs.readFileSync(log,'utf8').split('\n').filter(Boolean).map(s=>JSON.parse(s))};};
 const good=run(window);assert.equal(good.status,0,good.stderr);const w=good.rows.at(-1);assert.equal(w.result,'QQ_WEBSOCKET_WINDOW_READONLY_COMPLETE');assert.deepEqual(w.blocking,[{database:'api',table:'agent_runs',count:1}]);assert.equal(w.tasksRetried,false);assert.equal(w.locksModified,false);
 const q=run(outbox);assert.equal(q.status,0,q.stderr);assert.equal(q.rows.at(-1).result,'QQ_WEBSOCKET_OUTBOX_CLASSIFICATION_READONLY_COMPLETE');assert.equal(q.rows.find(r=>r.section==='outboxSummary').blocking,1);assert.equal(q.rows.at(-1).releaseWindowApproved,false);assert.equal(q.calls.filter(a=>a.includes('psql')).length,1);
 const missing=run(window,{missing:true});assert.equal(missing.status,0);assert(missing.rows.at(-1).missing.includes('agent_runs'));
 for(const [values,code]of [[{duplicate:true},'DATABASE_REFERENCE_REQUIRED'],[{badProtocol:true},'DATABASE_REFERENCE_INVALID'],[{sqlFailure:true},'READONLY_DOCKER_READ_FAILED']]){const r=run(window,values);assert.equal(r.status,1);assert.equal(r.rows.at(-1).code,code);if(!values.sqlFailure)assert.equal(r.calls.some(a=>a.includes('psql')),false);}
 const target=scripts+'/'+names[1],original=fs.readFileSync(target);fs.appendFileSync(target,"\nthrow Error('CHANGED_PUBLIC_SOURCE_EXECUTED');\n");manifest();const changed=run(window);assert.equal(changed.status,1);assert.equal(changed.rows.at(-1).code,'READONLY_PUBLIC_SOURCE_CHANGED');assert.equal(changed.calls.length,0);fs.writeFileSync(target,original);manifest();
 const outside=dir+'/outside.mjs';fs.writeFileSync(outside,original,{mode:0o600});fs.unlinkSync(target);fs.symlinkSync(outside,target);const linked=run(outbox);assert.equal(linked.status,1);assert.equal(linked.rows.at(-1).code,'READONLY_PUBLIC_SOURCE_CHANGED');assert.equal(linked.calls.length,0);fs.unlinkSync(target);fs.writeFileSync(target,original,{mode:0o600});
 fs.chmodSync(release,0o770);const writable=run(window);assert.equal(writable.status,1);assert.equal(writable.rows.at(-1).code,'READONLY_SOURCE_DIRECTORY_UNSAFE');assert.equal(writable.calls.length,0);fs.chmodSync(release,0o700);
 fs.chmodSync(target,0o660);const writableFile=run(outbox);assert.equal(writableFile.status,1);assert.equal(writableFile.rows.at(-1).code,'READONLY_PUBLIC_SOURCE_CHANGED');assert.equal(writableFile.calls.length,0);fs.chmodSync(target,0o600);
 assert.deepEqual(Object.fromEntries(names.map(n=>[n,sha(fs.readFileSync(scripts+'/'+n))])),baseline);
});
test('window diagnosis reports missing required ledgers without manufacturing zero counts',()=>{
 const result=collectWSWindow({exists:()=>false},{api:{},qq:{}},()=>{});assert(result.missing.includes('agent_runs'));assert(!result.missing.includes('agent_interactions'));assert.equal(result.blocking.length,0);
});
test('generated command parses and calls only existing read-only diagnostics',()=>{
 const body=wsWindowReadonlyCommand(),bash=process.platform==='win32'?'C:/Program Files/Git/bin/bash.exe':'bash';assert.equal(spawnSync(bash,['-n'],{input:body,encoding:'utf8'}).status,0);assert(body.includes('collectWSWindow(reader,databases)'));assert(!body.includes('updateQQWebSocket'));assert(!body.includes('MOOYU_QQ_WEBSOCKET_AUTH'));assert(!body.includes('docker stop'));assert(!body.includes('flock'));assert(!body.includes('mkdir'));
 const script=body.split("<<'NODE'\n")[1].split('\nNODE\n')[0];assert.equal(spawnSync(process.execPath,['--input-type=module','--check'],{input:script,encoding:'utf8'}).status,0);
});
