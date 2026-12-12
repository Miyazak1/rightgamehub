import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {randomBytes} from 'node:crypto';import {spawn} from 'node:child_process';
import {createVersionedPublicBackup,verifyVersionedPublicBackup} from '../../scripts/agent-public-versioned-backup.mjs';
import {acquireHostReleaseLease} from '../../scripts/agent-public-host-barrier.mjs';
import {containerReceipt,digest} from '../../scripts/agent-public-release-common.mjs';
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'public-versioned-backup-')),secret=randomBytes(20).toString('hex'),containers=['api','qq'].map(role=>({Id:digest(role),Image:'sha256:'+digest('image-'+role),Name:'/fixture-'+role,Config:{Env:[],Cmd:['postgres'],Labels:{}},HostConfig:{},Mounts:[],NetworkSettings:{Networks:{}},RestartCount:0,State:{Running:true,Paused:false,StartedAt:'2026-12-04T00:00:00Z'}})),calls=[];
 const sources=Object.fromEntries(containers.map((c,i)=>[['api','qq'][i],{container:containerReceipt(c),database:'fixture',user:'fixture',port:5432,password:secret}]));
 const lease=acquireHostReleaseLease({lockDirectory:path.join(dir,'lease'),recordDirectory:path.join(dir,'events'),bindingSha256:digest('fixture')});
 const readDocker=args=>{assert.equal(args[0],'inspect');return JSON.stringify(args.slice(1).map(id=>containers.find(c=>c.Id===id)));};
 const spawnProcess=(program,args,options)=>{
  assert.equal(program,'docker');calls.push(args);assert(!args.some(value=>value.includes(secret)));
  const catalog=args.includes('pg_restore');return spawn(process.execPath,['-e',catalog?"process.stdin.resume();process.stdin.on('end',()=>process.stdout.write(';catalog\\n;one\\n;two\\n;three\\n;four\\n1; 123 456 TABLE fixture synthetic\\n'));":"process.stdin.resume();process.stdin.on('end',()=>process.stdout.write('PGDMP'+'x'.repeat(80)));"],options);
 };
 return {dir,secret,containers,calls,sources,lease,readDocker,spawnProcess,directory:path.join(dir,'backup-one'),maxBytes:1024,reserveBytes:1024**3,
  fence:{async assertHeld(){return {held:true};}},barrier:{async assertHeld(){return {held:true};}},assertQuiet:async()=>({clear:true,databaseWrites:false,hostWriterBarrierRequired:true})};
}
test('fresh versioned exports pin both checksums and catalogs; prior versions survive and passwords stay out of arguments and receipts',async()=>{
 const f=fixture(),first=await createVersionedPublicBackup(f);assert.equal(first.catalogsReadable,true);assert.equal(first.restoreTested,false);assert.equal(verifyVersionedPublicBackup(first).fresh,true);
 const second=await createVersionedPublicBackup({...f,directory:path.join(f.dir,'backup-two')});assert.equal(verifyVersionedPublicBackup(second).fresh,true);assert(fs.existsSync(path.join(first.directory,'api.dump')));
 assert.equal(f.calls.length,8);assert(!fs.readFileSync(first.receiptFile,'utf8').includes(f.secret));assert(!fs.readFileSync(f.lease.events,'utf8').includes(f.secret));
 await assert.rejects(createVersionedPublicBackup(f),/NEW_DIRECTORY/);f.lease.finish();
});
test('stale, substituted, changed and shared archive evidence cannot satisfy a pinned backup',async()=>{
 for(const kind of ['stale','receipt','content','hardlink']){
  const f=fixture(),proof=await createVersionedPublicBackup(f);
  if(kind==='stale')assert.throws(()=>verifyVersionedPublicBackup({...proof,now:Date.now()+1000000}),/FRESH_SET/);
  if(kind==='receipt'){fs.appendFileSync(proof.receiptFile,' ');assert.throws(()=>verifyVersionedPublicBackup(proof),/RECEIPT_CHANGED/);}
  if(kind==='content'){fs.appendFileSync(path.join(proof.directory,'api.dump'),'altered');assert.throws(()=>verifyVersionedPublicBackup(proof),/CONTENT_CHANGED/);}
  if(kind==='hardlink'){fs.linkSync(path.join(proof.directory,'qq.dump'),path.join(f.dir,'external-link'));assert.throws(()=>verifyVersionedPublicBackup(proof),/CONTENT_CHANGED/);}
  f.lease.finish();
 }
});
test('unknown source, identity drift and nonquiet databases fail before exporting or creating a backup directory',async()=>{
 for(const kind of ['duplicate','identity','quiet','password']){
  const f=fixture();if(kind==='duplicate')f.sources.qq.container=f.sources.api.container;
  if(kind==='identity')f.containers[0].Config.Env.push('UNREVIEWED=true');
  if(kind==='quiet')f.assertQuiet=async()=>({clear:false,databaseWrites:false,hostWriterBarrierRequired:true});
  if(kind==='password')f.sources.api.password+='\n';
  await assert.rejects(createVersionedPublicBackup(f),/PUBLIC_BACKUP_/);assert.equal(f.calls.length,0);assert.equal(fs.existsSync(f.directory),false);f.lease.finish();
 }
});
test('archive/catalog failure and owner loss retain partial output and stop without a second export or automatic retry',async()=>{
 for(const kind of ['archive','catalog','owner']){
  const f=fixture(),original=f.spawnProcess;let assertions=0;
  if(kind==='owner')f.fence.assertHeld=async()=>{if(++assertions===3)throw Object.assign(Error('owner lost'),{code:'PUBLIC_BACKUP_OWNER_LOST'});};
  if(kind==='archive'||kind==='catalog')f.spawnProcess=(program,args,options)=>{
   const failNow=kind==='archive'&&!args.includes('pg_restore')||kind==='catalog'&&args.includes('pg_restore');
   if(!failNow)return original(program,args,options);f.calls.push(args);
   return spawn(process.execPath,['-e',"process.stdin.resume();process.stdin.on('end',()=>{process.stdout.write('partial');process.exitCode=1;});"],options);
  };
  await assert.rejects(createVersionedPublicBackup(f));assert(fs.existsSync(path.join(f.directory,'api.dump.partial')));assert.equal(fs.existsSync(path.join(f.directory,'backup.private.json')),false);
  assert.equal(f.calls.filter(args=>!args.includes('pg_restore')).length,1);assert.throws(()=>f.lease.finish(),/REVIEW/);assert(fs.existsSync(f.lease.lock));f.lease.abandon();
 }
});
