import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {pathToFileURL} from 'node:url';import {createHash} from 'node:crypto';
import {PublicDomainReviewReader} from '../../scripts/agent-public-domain-review-reader.mjs';
import * as diagnostic from '../../scripts/diagnose-final-audit-readonly.mjs';
import * as pure from '../../scripts/agent-public-historical-event-diagnostic-contracts.mjs';
import {PUBLIC_READONLY_SOURCE_FILES} from '../../scripts/agent-public-readonly-command.mjs';
import {SCHEDULE_INVARIANT_SQL} from '../../scripts/agent-public-historical-compose-context-contracts.mjs';
import {SCHEDULE_AUDIT_SQL} from '../../scripts/agent-schedule-audit-sql.mjs';
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const db={container:'fixture-db',user:'fixture',database:'fixture'};

test('shared domain reader retains all eight authority, schedule and QQ fingerprints through read-only SQL',()=>{
 const calls=[],reader=new PublicDomainReviewReader(os.tmpdir(),{run:args=>{calls.push(args);return 'stable';}});reader.state={databases:{api:db,qq:db},retained:'unchanged'};const before=JSON.stringify(reader.state),out=reader.invariants();
 assert.deepEqual(Object.keys(out),['agent_accounts','agent_capability_grants','agent_policy_profiles','agent_policy_profile_assignments','agent_blog_automation_settings','schedules','qq.settings','qq.control_settings']);assert.equal(calls.length,8);assert.equal(calls[5].at(-1),SCHEDULE_INVARIANT_SQL);assert.equal(JSON.stringify(reader.state),before);for(const args of calls){assert(args.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000'));assert(args.includes('ON_ERROR_STOP=1'));assert(args.at(-1).startsWith('SELECT '));}
});

test('domain reader requires an explicit capability and rejects writes and invalid identifiers before the runner',()=>{
 assert.throws(()=>new PublicDomainReviewReader(os.tmpdir()),/EXPLICIT_COMPOSE_REVIEW_RUNNER_REQUIRED/);let calls=0;const reader=new PublicDomainReviewReader(os.tmpdir(),{run:()=>{calls++;return 'stable';}});
 for(const sql of ['UPDATE x SET y=1','SELECT 1; DELETE FROM x','SELECT pg_sleep(1);','SELECT 1 COPY'])assert.throws(()=>reader.sql(db,sql),/READONLY_SQL_REQUIRED/);
 for(const field of ['container','user','database'])assert.throws(()=>reader.sql({...db,[field]:'invalid;value'},'SELECT 1'),/DATABASE_IDENTIFIER_INVALID/);assert.equal(calls,0);
});

test('diagnostic exports retain original classification and omit event payloads from compact output',()=>{
 assert.equal(diagnostic.classifyPendingEvent.toString(),pure.classifyPendingEvent.toString());assert.equal(diagnostic.summarizePendingEvents.toString(),pure.summarizePendingEvents.toString());assert(!diagnostic.OUTBOX_DETAILS_SQL.includes('SELECT o.payload_json'));
 const e={aggregate_type:'stage',event_type:'stage.available',status:'pending',attempts:0,lease_until:null,stage_id:'s',run_id:'r',stage_status:'succeeded',run_status:'succeeded',payload_binding_matches:true,payload_json:{private:'not-for-output'}};assert(!JSON.stringify(diagnostic.summarizePendingEvents([e])).includes('not-for-output'));
});

test('the shared diagnostic reader exposes no deployment or recovery mutation method',()=>{
 const names=new Set();for(let p=PublicDomainReviewReader.prototype;p&&p!==Object.prototype;p=Object.getPrototypeOf(p))for(const n of Object.getOwnPropertyNames(p))names.add(n);
 for(const name of ['prepare','save','backup','upgrade','rollback','paperClose','restart','migrate','retry'])assert(!names.has(name));
});

test('actual diagnostic reads private synthetic retained records without loading old host code and redacts query failures',{skip:process.env.AGENT_PUBLIC_DOMAIN_REVIEW_FIXTURE!=='1'},()=>{
 assert.equal(process.platform,'linux');assert.equal(process.getuid(),0);assert.equal(fs.readFileSync('/run/agent-public-domain-review-fixture','utf8'),'isolated-no-host-mounts');
 const work=fs.mkdtempSync(path.join(os.tmpdir(),'public-domain-review-')),scripts=path.join(work,'scripts'),bin=path.join(work,'bin'),root='/www/backup/gamehub/agent-cutover-files-post-paper-20261122-r1';fs.mkdirSync(scripts,{recursive:true});fs.mkdirSync(bin);assert(!fs.existsSync(root));fs.mkdirSync(root,{recursive:true,mode:0o700});
 for(const name of [...PUBLIC_READONLY_SOURCE_FILES['native-mode'],'diagnose-final-audit-readonly.mjs','agent-schedule-audit-sql.mjs'])fs.copyFileSync(new URL('../../scripts/'+name,import.meta.url),path.join(scripts,name));
 fs.writeFileSync(path.join(scripts,'agent-server-cutover.mjs'),"throw Error('OLD_HOST_CODE_MUST_NOT_EXECUTE');\n");
 const roles=[{role:'api',container:'fixture-api'},{role:'worker',container:'fixture-worker'},{role:'scheduler',container:'fixture-scheduler'}],agent='fixture-agent',state={agentId:agent,roles,databases:{api:db,qq:db},invariants:Object.fromEntries(['agent_accounts','agent_capability_grants','agent_policy_profiles','agent_policy_profile_assignments','agent_blog_automation_settings','schedules','qq.settings','qq.control_settings'].map(k=>[k,'stable'])),executionLocked:true};fs.writeFileSync(root+'/state.private.json',JSON.stringify(state),{mode:0o600});
 const events=[{aggregate_type:'stage',event_type:'stage.available',status:'pending',attempts:0,lease_until:null,stage_id:'s',run_id:'r',stage_status:'succeeded',run_status:'succeeded',payload_binding_matches:true,workflow_key:'blog.project.single'}];
 const replies={[diagnostic.OUTBOX_SUMMARY_SQL]:JSON.stringify([{count:1,status:'pending'}]),[diagnostic.OUTBOX_DETAILS_SQL]:JSON.stringify(events),[SCHEDULE_AUDIT_SQL]:JSON.stringify([{workflow:'fixture',enabled:false}])};fs.writeFileSync(path.join(work,'replies.json'),JSON.stringify(replies));
 const mock=String.raw`const fs=require('fs'),args=process.argv.slice(2),work=process.env.DOMAIN_REVIEW_FIXTURE;
fs.appendFileSync(work+'/calls.jsonl',JSON.stringify(args)+'\n');
if(args[0]==='inspect'){const account='fixture-agent',key='fixture';console.log(JSON.stringify(args.slice(1).map(name=>({Config:{Env:name==='fixture-worker'?['QQ_ADMIN_AGENT_USER_ID='+account]:['QQ_ADMIN_AGENT_USER_ID='+account,'AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID='+account,'AGENT_SECRET_ENCRYPTION_KEY='+key,'AGENT_GITHUB_RESEARCH_TOKEN='+key]}}))));}
else if(args.includes('psql')){const sql=args.at(-1),replies=JSON.parse(fs.readFileSync(work+'/replies.json'));if(process.env.DOMAIN_REVIEW_MODE==='sql-error'&&sql===Object.keys(replies)[0]){process.stderr.write('ERROR: 42P01 PRIVATE_ERROR_CANARY');process.exitCode=1;}else console.log(sql.startsWith('SELECT md5(')?'stable':replies[sql]??'[]');}
else if(args[0]==='exec'&&args[1]==='fixture-scheduler'&&args[2]==='node'&&args[3]==='-e'){console.log(JSON.stringify(process.env.DOMAIN_REVIEW_MODE==='source-error'?{readFailed:true}:{file:'fixture-source',sha256:'fixture-digest',targetRunIdPresent:true}));}
else{process.stderr.write('UNEXPECTED_COMMAND');process.exitCode=1;}`;
 fs.writeFileSync(path.join(bin,'docker'),'#!'+process.execPath+'\n'+mock,{mode:0o700});const before=hash(root+'/state.private.json'),entry=pathToFileURL(path.join(scripts,'diagnose-final-audit-readonly.mjs')).href;
 for(const [mode,compact]of [['good',false],['good',true],['sql-error',true],['source-error',true]]){const r=spawnSync(process.execPath,['--input-type=module','-e','import {diagnose} from '+JSON.stringify(entry)+';diagnose({compact:'+compact+'});'],{encoding:'utf8',timeout:20000,env:{...process.env,PATH:bin+':'+process.env.PATH,DOMAIN_REVIEW_FIXTURE:work,DOMAIN_REVIEW_MODE:mode}});assert.equal(r.status,0,r.stderr);assert(!r.stdout.includes('PRIVATE_ERROR_CANARY'));assert(!r.stdout.includes('OLD_HOST_CODE_MUST_NOT_EXECUTE'));const lines=r.stdout.trim().split('\n'),report=JSON.parse(lines.find(s=>s.startsWith('DIAGNOSTIC ')).slice(11));assert.equal(report.result,mode==='good'?'READONLY_DIAGNOSTIC_COMPLETE':'READONLY_DIAGNOSTIC_HAS_ERRORS');assert.equal(report.executionLockedStillTrue,true);assert.equal(report.eventStatusesModified,false);assert.equal(report.servicesChanged,false);if(mode==='sql-error')assert(report.errors.some(e=>e.code==='SQLSTATE_42P01'));if(mode==='source-error')assert(report.errors.some(e=>e.code==='SOURCE_FILE_READ_FAILED'));if(mode==='good'){const identity=JSON.parse(lines.find(s=>s.startsWith('identityPermissionsAndScheduleCorrected ')).split(' ').slice(1).join(' '));assert.deepEqual(identity.changedDomains,[]);assert.equal(identity.keysMatchWithoutValues,true);if(compact){const summary=JSON.parse(lines.find(s=>s.startsWith('outboxEventContext ')).slice(19));assert.equal(summary.eventsInspected,1);assert.equal(summary.eventStatusesModified,false);assert(!Object.hasOwn(summary,'payload_json'));}}}
 assert.equal(hash(root+'/state.private.json'),before);const calls=fs.readFileSync(path.join(work,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);assert(calls.length>0);assert(calls.every(a=>a[0]==='inspect'||a[0]==='exec'&&(a.includes('psql')&&a.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000')||a[1]==='fixture-scheduler'&&a[2]==='node'&&a[3]==='-e')));
});
