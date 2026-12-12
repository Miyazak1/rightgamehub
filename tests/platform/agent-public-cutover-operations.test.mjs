import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {Cutover,WINDOW_QUERIES} from '../../scripts/agent-public-cutover.mjs';
import {CUTOVER_TOOL_FILES,CUTOVER_LAUNCHER_FILE,cutoverToolBundle} from '../../scripts/agent-public-cutover-bundle.mjs';
import {CUTOVER_CONTROL_FILE,parseCutoverReadonlyControls} from '../../scripts/agent-public-cutover-controls.mjs';
import {cutoverRecordEntry,walkCutoverRecordFiles} from '../../scripts/agent-public-cutover-record-files.mjs';
import {createCutoverBackend} from './fixtures/public-cutover-backend.mjs';
import {verifyStagingArtifacts} from '../../scripts/stage-agent-release.mjs';

const root=new URL('../../',import.meta.url),sha=b=>createHash('sha256').update(b).digest('hex');
const temporary=()=>fs.mkdtempSync(path.join(os.tmpdir(),'public-cutover-'));

test('all original cutover operations remain callable without an implicit host call',()=>{
 const calls=[],tool=new Cutover(temporary(),{run:(...args)=>calls.push(args)});
 for(const method of ['inspect','load','save','compose','model','sql','jsonSQL','exists','invariants','checkConfiguration','checkWindow','captureRole','prepare','verifyArchive','verifyBackups','backup','stop','paperClose','up','upgrade','completeMigration','abortBeforeMigration','rollback','persistTools'])assert.equal(typeof tool[method],'function',method);
 assert.deepEqual(calls,[]);
});

test('fixed inventory retains every busy ledger and rejects any evidence change',()=>{
 const bytes=fs.readFileSync(new URL(CUTOVER_CONTROL_FILE,root)),controls=parseCutoverReadonlyControls(bytes);
 assert.deepEqual(WINDOW_QUERIES,controls.windowQueries);assert.equal(WINDOW_QUERIES.length,15);
 assert.equal(Object.isFrozen(WINDOW_QUERIES),true);assert(WINDOW_QUERIES.every(Object.isFrozen));
 assert.throws(()=>parseCutoverReadonlyControls(Buffer.concat([bytes,Buffer.from(' ')])),/CUTOVER_READONLY_CONTROLS_CHANGED/);
 const seen=[],tool=new Cutover(temporary(),{run:()=>assert.fail('unexpected host operation')});
 tool.state={paperClosed:true,roles:[],databases:{api:{name:'api'},qq:{name:'qq'}}};
 tool.checkConfiguration=()=>true;tool.exists=(db,table)=>{seen.push([db.name,table]);return true;};
 tool.jsonSQL=()=>({total:17,retainedCompleted:17});
 for(const selected of WINDOW_QUERIES.filter(row=>row[1]!=='agent_runtime_outbox')){
  tool.sql=(db,sql)=>sql.includes('FROM '+selected[1]+' t WHERE ')?'1':'0';
  assert.throws(()=>tool.checkWindow(),/RELEASE_WINDOW_BUSY/,selected[1]);
 }
 tool.sql=()=> '0';assert.equal(tool.checkWindow().idle,true);
 for(const [database,table]of WINDOW_QUERIES)assert(seen.some(row=>row[0]===database&&row[1]===table),table);
 tool.jsonSQL=()=>({total:17,retainedCompleted:16});assert.throws(()=>tool.checkWindow(),/RELEASE_WINDOW_BUSY/);
});

test('SQL reads reject mutations and generation-only records cannot be loaded for execution',()=>{
 const calls=[],record=temporary(),tool=new Cutover(record,{run:args=>{calls.push(args);return '0';}}),db={container:'synthetic-db',user:'synthetic_user',database:'synthetic_database'};
 for(const sql of ['DELETE FROM x','SELECT 1; DELETE FROM x','SELECT * FROM x FOR UPDATE','SET role=admin'])assert.throws(()=>tool.sql(db,sql),/READONLY_SQL_REQUIRED/);
 tool.sql(db,'SELECT count(*) FROM x');assert.equal(calls.length,1);assert(calls[0].includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000'));
 fs.writeFileSync(path.join(record,'state.private.json'),JSON.stringify({executionLocked:true}));
 assert.throws(()=>tool.load(),/GENERATION_ONLY_RECORD_EXECUTION_LOCKED/);assert.equal(calls.length,1);
});

test('backup verification decodes both databases and rejects partial, stale or corrupted archives',()=>{
 const record=temporary(),calls=[],at=100000000,tool=new Cutover(record,{now:()=>at,run:(args,options)=>{calls.push(args);assert.equal(fs.fstatSync(options.stdio[0]).isFile(),true);return '';}});
 const backups=['api','qq'].map(role=>{const file=path.join(record,role+'.dump');fs.writeFileSync(file,'synthetic archive '+role);return{role,path:file,sha256:sha(fs.readFileSync(file)),bytes:fs.statSync(file).size,at,quiesced:true};});
 tool.state={databases:{api:{container:'api-db'},qq:{container:'qq-db'}},backups};tool.verifyBackups();
 assert.equal(calls.length,4);for(const name of ['api-db','qq-db'])for(const mode of ['--list','--file=/dev/null'])assert(calls.some(a=>a.includes(name)&&a.includes(mode)));
 const original=structuredClone(backups);
 for(const mutate of [v=>v.pop(),v=>v[1].role='api',v=>v[0].quiesced=false,v=>v[0].at=at-1800001,v=>v[0].at=at+10001]){
  tool.state.backups=structuredClone(original);mutate(tool.state.backups);assert.throws(()=>tool.verifyBackups(),/BACKUPS_REQUIRED|BACKUP_STALE_OR_CHANGED/);
 }
 tool.state.backups=structuredClone(original);fs.appendFileSync(backups[0].path,'corrupt');assert.throws(()=>tool.verifyBackups(),/BACKUP_STALE_OR_CHANGED/);
});

test('partial migration cannot trigger rollback or an abort against a changed schema',()=>{
 const calls=[],tool=new Cutover(temporary(),{run:()=>assert.fail('unexpected host operation')});
 tool.state={phase:'migrating',databases:{api:{}},migrationCatalog:Array.from({length:166},(_,i)=>[String(i),String(i)])};
 tool.sql=()=> '164';tool.stop=()=>calls.push('stop');tool.backup=()=>calls.push('backup');tool.compose=()=>calls.push('compose');
 assert.throws(()=>tool.rollback(),/PARTIAL_SCHEMA_REQUIRES_FORWARD_COMPLETION/);assert.deepEqual(calls,[]);
 tool.jsonSQL=()=>tool.state.migrationCatalog.slice(0,164);assert.throws(()=>tool.abortBeforeMigration(),/PREMIGRATION_ABORT_REQUIRES_UNCHANGED_SCHEMA163/);assert.deepEqual(calls,[]);
 tool.state.phase='upgraded';assert.throws(()=>tool.completeMigration(),/MIGRATION_PHASE_INVALID/);
 tool.state.phase='migrating';assert.throws(()=>tool.upgrade(),/PREPARED_OR_ROLLED_BACK_PHASE_REQUIRED/);
});

test('complete record bundle imports independently and integrity guards reject nested tampering',async()=>{
 const record=temporary(),tool=new Cutover(record,{run:()=>assert.fail('unexpected host operation')});
 tool.state={phase:'prepared',files:[]};const launcher=tool.persistTools();
 const expected=cutoverToolBundle({read:p=>fs.readFileSync(new URL(p,root))});
 assert.equal(expected.length,CUTOVER_TOOL_FILES.length+1);assert.equal(walkCutoverRecordFiles(record).length,expected.length);
 for(const row of expected)assert.deepEqual(fs.readFileSync(cutoverRecordEntry(record,row.path)),row.bytes,row.path);
 for(const binding of tool.state.files)assert.equal(sha(fs.readFileSync(binding.path)),binding.sha256);
 const loaded=await import(pathToFileURL(launcher).href);assert.equal(typeof loaded.Cutover,'function');
 for(const value of ['../outside','scripts/../outside','/outside','scripts//file','C:/outside','scripts\\file'])assert.throws(()=>cutoverRecordEntry(record,value),/INVALID_RECORDED_FILENAME/);
 const nested=tool.state.files.find(row=>row.path.endsWith('agent-public-cutover-controls.mjs'));fs.appendFileSync(nested.path,'\n// tamper\n');assert.throws(()=>tool.checkConfiguration(),/CONFIGURATION_FILE_CHANGED/);
 assert.throws(()=>tool.persistTools(),/EEXIST/);
});

test('record walker refuses symbolic links and non-file objects', {skip:process.platform==='win32'?'Symlink creation needs a separate OS privilege on Windows':false},()=>{
 const record=temporary(),outside=temporary();fs.writeFileSync(path.join(outside,'data'),'private');fs.symlinkSync(outside,path.join(record,'linked'),'dir');
 assert.throws(()=>cutoverRecordEntry(record,'linked/data'),/REGULAR_RECORDED_FILE_REQUIRED/);assert.throws(()=>walkCutoverRecordFiles(record),/REGULAR_RECORDED_FILE_REQUIRED/);
 const empty=temporary(),link=path.join(temporary(),'empty-link');fs.symlinkSync(empty,link,'dir');assert.throws(()=>walkCutoverRecordFiles(link),/EXACT_PRIVATE_RECORD_DIRECTORY_REQUIRED/);
});

test('staging verifies nested runtime modules before allowing any host action',async()=>{
 const record=temporary(),file=path.join(record,'scripts','runtime.mjs');fs.mkdirSync(path.dirname(file));fs.writeFileSync(file,'export const fixture=true;\n');
 const artifacts={files:[{name:'scripts/runtime.mjs',sha256:sha(fs.readFileSync(file))}]};await verifyStagingArtifacts(record,artifacts);
 await assert.rejects(verifyStagingArtifacts(record,{files:[{name:'../outside',sha256:'a'.repeat(64)}]}),/INVALID_RECORDED_FILENAME/);
 fs.appendFileSync(file,'// altered');await assert.rejects(verifyStagingArtifacts(record,artifacts),/ARTIFACT_CHECKSUM_FAILED/);
});

const hostOptions={skip:process.platform==='win32'||process.env.AGENT_PUBLIC_CUTOVER_FIXTURE!=='1'?'Requires the explicitly isolated Linux fixture':false};
function hostFixture(){
 assert.equal(fs.readFileSync('/run/public-cutover-fixture','utf8'),'network-none-no-host-data');assert(!fs.existsSync('/var/run/docker.sock'));
 const manifest=JSON.parse(fs.readFileSync('/legacy-release.json')),directory=temporary(),backend=createCutoverBackend(directory,manifest),record=path.join(directory,'record'),tool=new Cutover(record,{run:backend.run,now:()=>backend.state.clock});
 return{...backend,tool,record,manifest};
}
test('full prepare, double backup, migration, explicit rollback and persisted tools retain protection',hostOptions,async()=>{
 const f=hostFixture(),before=f.protectedSnapshot(),result=await f.tool.prepare(f.spec,f.manifest);assert.equal(result.prepared,true);assert.equal(f.tool.state.files.filter(row=>row.path.includes('/scripts/')).length,CUTOVER_TOOL_FILES.filter(p=>p.startsWith('scripts/')).length);
 const copied=await import(pathToFileURL(path.join(f.record,CUTOVER_LAUNCHER_FILE)).href),tool=new copied.Cutover(f.record,{run:f.run,now:()=>f.state.clock});tool.load();
 assert.equal(tool.upgrade().upgraded,true);assert.equal(f.state.catalog.length,166);assert.equal(f.state.participants.get('123456'),false);assert.equal(f.state.participants.get('987654'),true);
 assert.equal(tool.state.backups.length,2);assert(tool.state.backups.every(v=>v.quiesced));assert.equal(tool.state.phase,'upgraded');assert.equal(f.protectedSnapshot(),before);
 const rollback=tool.rollback();assert.equal(rollback.originalDatabaseRestored,false);assert.equal(f.state.catalog.length,166);assert.equal(tool.state.phase,'rolled-back');assert.equal(f.protectedSnapshot(),before);
 assert.equal(f.state.containers[f.names.paper].State.Running,false);assert.equal(f.state.containers[f.names.paper].HostConfig.RestartPolicy.Name,'no');
 assert(!f.state.operations.some(args=>args.includes('pg_restore')&&args.includes('-d')));assert(f.state.operations.filter(args=>args.includes('pg_dump')).length>=8);
});
test('failed backup stops before service changes and partial schema requires explicit forward completion',hostOptions,async()=>{
 const f=hostFixture();await f.tool.prepare(f.spec,f.manifest);f.state.failDump=true;const start=f.state.operations.length;
 assert.throws(()=>f.tool.upgrade(),/SYNTHETIC_DUMP_FAILED/);assert.equal(f.tool.state.phase,'prepared');assert(!f.state.operations.slice(start).some(args=>args.includes('stop')||args.includes('up')));
 f.state.failDump=false;f.state.failMigration=true;assert.throws(()=>f.tool.upgrade(),/SYNTHETIC_MIGRATION_INTERRUPTED/);assert.equal(f.state.catalog.length,164);assert.equal(f.tool.state.phase,'migrating');
 const interrupted=f.state.operations.length;assert.throws(()=>f.tool.rollback(),/PARTIAL_SCHEMA_REQUIRES_FORWARD_COMPLETION/);assert.throws(()=>f.tool.abortBeforeMigration(),/PREMIGRATION_ABORT_REQUIRES_UNCHANGED_SCHEMA163/);assert(!f.state.operations.slice(interrupted).some(args=>args.includes('stop')||args.includes('up')));
 f.state.failMigration=false;f.tool.completeMigration();assert.equal(f.state.catalog.length,166);assert.equal(f.tool.state.phase,'migrated');assert.equal(f.tool.rollback().rolledBack,true);
});
test('generation-only prepare produces a complete locked record; unchanged pre-migration abort is explicit',hostOptions,async()=>{
 const f=hostFixture(),locked=await f.tool.prepare(f.spec,f.manifest,{generationOnly:true});assert.equal(locked.executionLocked,true);assert.equal(locked.prepared,false);
 const imported=await import(pathToFileURL(path.join(f.record,CUTOVER_LAUNCHER_FILE)).href);assert.throws(()=>new imported.Cutover(f.record,{run:f.run}).load(),/GENERATION_ONLY_RECORD_EXECUTION_LOCKED/);
 const g=hostFixture();await g.tool.prepare(g.spec,g.manifest);for(const role of ['worker','api','scheduler'])g.tool.stop(g.tool.state.roles.find(r=>r.role===role));g.tool.state.phase='stopped';g.tool.paperClose();assert.equal(g.tool.abortBeforeMigration().abortedBeforeMigration,true);assert.equal(g.state.catalog.length,163);
});

test('default CLI and generated upgrade/rollback Bash run from the complete private record under real locks',hostOptions,()=>{
 const f=hostFixture(),directory=path.dirname(f.record),bin=path.join(directory,'bin');fs.mkdirSync(bin);
 const driver=new URL('./fixtures/public-cutover-driver.cjs',import.meta.url).pathname,spec=path.join(directory,'spec.json');fs.writeFileSync(spec,JSON.stringify(f.spec));
 fs.writeFileSync(path.join(bin,'docker'),'#!/bin/sh\nexec '+JSON.stringify(process.execPath)+' '+JSON.stringify(driver)+' "$@"\n',{mode:0o700});
 const env={...process.env,PUBLIC_CUTOVER_DRIVER_ROOT:directory,PATH:bin+':'+process.env.PATH},invoke=(exe,args,success=true)=>{const r=spawnSync(exe,args,{env,encoding:'utf8',timeout:120000,maxBuffer:4*1024**2});assert.equal(r.status===0,success,r.stdout+'\n'+r.stderr);return r;};
 const entry=new URL('../../scripts/agent-public-cutover.mjs',import.meta.url).pathname;
 assert.equal(JSON.parse(invoke(process.execPath,[entry,'prepare',spec,'/legacy-release.json',f.record]).stdout).prepared,true);
 const lease='/var/lock/mooyu-agent-plugin-cutover.lock';fs.mkdirSync(lease);fs.writeFileSync(lease+'/owner.fixture','retained');
 assert(invoke('bash',[f.record+'/upgrade.sh'],false).stderr.includes('RELEASE_WINDOW_LOCKED'));assert.equal(fs.readFileSync(lease+'/owner.fixture','utf8'),'retained');fs.unlinkSync(lease+'/owner.fixture');fs.rmdirSync(lease);
 assert.equal(JSON.parse(invoke('bash',[f.record+'/upgrade.sh']).stdout).upgraded,true);assert.equal(JSON.parse(invoke('bash',[f.record+'/rollback.sh']).stdout).rolledBack,true);
 const state=JSON.parse(fs.readFileSync(f.record+'/state.private.json')),backend=JSON.parse(fs.readFileSync(directory+'/backend.private.json'));assert.equal(state.phase,'rolled-back');assert.equal(backend.catalog.length,166);assert.equal(fs.existsSync(lease),false);
 assert(backend.operations.some(args=>args.includes('stop')));assert(!backend.operations.some(args=>args.includes('pg_restore')&&args.includes('-d')));
});
