import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {spawnSync} from 'node:child_process';
import {diagnosePublicRestoreMismatch,restoreSourceIdentity,publicMismatchDiagnosticShell} from '../../scripts/agent-public-restore-diagnostic.mjs';
import {dumpFingerprint} from '../../scripts/agent-public-logical-restore.mjs';
import {digest} from '../../scripts/agent-public-release-common.mjs';
async function fixture(action){
 const record=fs.mkdtempSync(path.join(os.tmpdir(),'public-restore-diagnostic-')),source={Id:'a'.repeat(64),Name:'/isolated-source',Image:'sha256:'+'b'.repeat(64),State:{Running:true,StartedAt:'2026-12-08T00:00:00Z'},RestartCount:0,Config:{Env:['UNPRINTED_VALUE=source-private-marker']},HostConfig:{ReadonlyRootfs:true},Mounts:[],NetworkSettings:{Networks:{}}},calls=[];
 const write=(name,value)=>fs.writeFileSync(path.join(record,name),typeof value==='string'?value:JSON.stringify(value),{mode:0o600});
 const sql="-- Name: a; Type: TABLE; Schema: public; Owner: owner\nCREATE TABLE public.a(id text);\n-- Name: a; Type: TABLE DATA; Schema: public; Owner: owner\nCOPY public.a (id) FROM stdin;\nprivate-row-marker\n\\.\nSELECT pg_catalog.setval('a_seq',9,true);\n";
 write('api-original.private.sql',sql);write('api-restored.private.sql',sql);write('plan.private.json',{sourceContainers:[{name:'isolated-source',hash:restoreSourceIdentity(source)}]});write('stopped.json',{result:'DATABASE_RESTORE_DRILL_STOPPED',code:'FULL_RESTORE_CONTENT_MISMATCH',completedDatabases:0});
 write('api-comparison.private.json',{original:await dumpFingerprint(path.join(record,'api-original.private.sql')),restored:await dumpFingerprint(path.join(record,'api-restored.private.sql')),matched:false});
 const run=args=>{calls.push(args);assert.deepEqual(args,['inspect','isolated-source']);return JSON.stringify([source]);};
 try{return await action({record,source,calls,run,write,sql});}finally{const owned=fs.realpathSync(record),base=fs.realpathSync(os.tmpdir());if(path.dirname(owned)!==base||!path.basename(owned).startsWith('public-restore-diagnostic-'))throw Error('OWNED_DIAGNOSTIC_FIXTURE_REQUIRED');fs.rmSync(owned,{recursive:true});}
}
test('actual diagnostic recomputes rows/sequences/schema, checks sources twice and cannot accept a restore or print values',()=>fixture(async f=>{
 const expected=digest(JSON.stringify({id:f.source.Id,image:f.source.Image,started:f.source.State.StartedAt,running:true,restarts:0,config:f.source.Config,host:f.source.HostConfig,mounts:[],networks:{}}));assert.equal(restoreSourceIdentity(f.source),expected);
 const r=await diagnosePublicRestoreMismatch(f);assert.equal(f.calls.length,2);assert.equal(r.restoreAccepted,false);assert.equal(r.acceptanceOverride,false);assert.equal(r.sourceDatabaseRead,false);assert.equal(r.sourceContainerIdentitiesUnchangedSinceRestoreStart,true);assert.equal(r.comparisons[0].booleanCheckNormalization.allRowAndSequenceFingerprintsRecomputed,true);assert(!JSON.stringify(r).includes('private-row-marker'));assert(!JSON.stringify(r).includes('source-private-marker'));assert.equal(r.targetsStarted,false);
}));
test('source identity changes before or after evidence inspection are refused without a service action',async()=>{
 await fixture(async f=>{f.source.State.Running=false;await assert.rejects(diagnosePublicRestoreMismatch(f),/SOURCE_CHANGED/);assert.equal(f.calls.length,1);});
 await fixture(async f=>{const run=args=>{if(f.calls.length===1)f.source.RestartCount++;return f.run(args);};await assert.rejects(diagnosePublicRestoreMismatch({...f,run}),/SOURCE_CHANGED/);assert.equal(f.calls.length,2);});
});
test('saved comparison metadata cannot stand in for changed actual SQL evidence',()=>fixture(async f=>{
 f.write('api-restored.private.sql',f.sql.replace('private-row-marker','changed-row-marker'));await assert.rejects(diagnosePublicRestoreMismatch(f),/SAVED_FINGERPRINT_CHANGED/);
}));
test('shared files are refused, and shell generation pins its runtime and complete tool closure without a dated private context',()=>fixture(async f=>{
 const link=path.join(f.record,'shared-source');fs.linkSync(path.join(f.record,'api-original.private.sql'),link);await assert.rejects(diagnosePublicRestoreMismatch(f),/PRIVATE_FILE_REQUIRED/);fs.unlinkSync(link);
 const shell=publicMismatchDiagnosticShell({record:f.record});assert.equal((shell.match(/sha256sum --check --status/g)??[]).length,7);assert(shell.includes('diagnosePublicRestoreMismatch'));for(const held of ['agent-server-cutover','agent-recovery-drill-common','database-restore-isolated','/www/backup/gamehub'])assert(!shell.includes(held));
 if(process.platform==='linux'){
  const peerRoot=fs.realpathSync(process.env.PUBLIC_RESTORE_DIAGNOSTIC_PEER_ROOT??f.record),bin=fs.mkdtempSync(path.join(peerRoot,'diagnostic-peer-')),ledger=path.join(f.record,'readonly-commands.private.jsonl');
  try{
  fs.writeFileSync(path.join(bin,'docker'),'#!/usr/bin/env node\nconst fs=require("fs"),a=process.argv.slice(2);if(JSON.stringify(a)!=='+JSON.stringify(JSON.stringify(['inspect','isolated-source']))+')process.exit(3);fs.appendFileSync('+JSON.stringify(ledger)+',JSON.stringify(a)+"\\n");console.log('+JSON.stringify(JSON.stringify([f.source]))+');\n',{mode:0o700});
  assert.equal(spawnSync(process.execPath,['--check',path.join(bin,'docker')],{encoding:'utf8'}).status,0);
  const peer=spawnSync(path.join(bin,'docker'),['inspect','isolated-source'],{encoding:'utf8',env:{...process.env,PATH:bin+path.delimiter+process.env.PATH}});assert.equal(peer.status,0,JSON.stringify({peerError:peer.error?.code,status:peer.status,signal:peer.signal}));fs.writeFileSync(ledger,'',{mode:0o600});
  const checked=spawnSync('/bin/bash',['-n'],{input:shell,encoding:'utf8'});assert.equal(checked.status,0);
  const executed=spawnSync('/bin/bash',[],{input:shell,encoding:'utf8',env:{...process.env,PATH:bin+path.delimiter+process.env.PATH},timeout:30000});assert.equal(executed.status,0,executed.stderr||executed.stdout);const result=JSON.parse(executed.stdout);assert.equal(result.restoreAccepted,false);assert.equal(result.sourceContainerIdentitiesUnchangedSinceRestoreStart,true);assert(!executed.stdout.includes('private-row-marker'));assert(!executed.stdout.includes('source-private-marker'));assert.equal(fs.readFileSync(ledger,'utf8').trimEnd().split('\n').length,2);
  console.log(JSON.stringify({result:'PUBLIC_RESTORE_DIAGNOSTIC_LINUX_SHELL_ACCEPTED',actualPinnedRuntimeAndTools:true,sourceMetadataPeerSynthetic:true,readonlyInspectCalls:2,sourceDatabaseRead:false,targetsStarted:false}));
  }finally{const owned=fs.realpathSync(bin);if(path.dirname(owned)!==peerRoot||!path.basename(owned).startsWith('diagnostic-peer-'))throw Error('OWNED_DIAGNOSTIC_PEER_REQUIRED');fs.rmSync(owned,{recursive:true});}
 }
}));
