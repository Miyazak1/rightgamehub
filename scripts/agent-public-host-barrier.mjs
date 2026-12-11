// Local-testable publication components. No production CLI, Compose update,
// migration, database restore, image import, or automatic resume is exposed.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {canonical,digest,containerReceipt,verifyFileReceipt} from './agent-public-release-common.mjs';

const fail=code=>{throw Object.assign(Error(code),{code});};
const id=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const label=value=>typeof value==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(value);
const fields=new Set(['action','role','targetId','bindingSha256','code','count']);
function safeFields(value){
 if(!value||Object.getPrototypeOf(value)!==Object.prototype)fail('PUBLIC_HOST_JOURNAL_FIELDS_INVALID');
 for(const [key,item]of Object.entries(value)){
  if(!fields.has(key)||key==='count'&&(!Number.isSafeInteger(item)||item<0)||
   ['targetId','bindingSha256'].includes(key)&&!id(item)||
   ['action','role'].includes(key)&&!label(item)||key==='code'&&!/^[A-Z][A-Z0-9_]{0,99}$/.test(item))fail('PUBLIC_HOST_JOURNAL_FIELDS_INVALID');
 }
 return value;
}
function newPath(filename){
 const parent=fs.realpathSync(path.dirname(path.resolve(filename))),result=path.join(parent,path.basename(filename));
 if(fs.existsSync(result))fail('PUBLIC_HOST_NEW_PATH_REQUIRED');return result;
}
export function verifyHostJournal(filename){
 const stat=fs.lstatSync(filename);if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>4*1024**2)fail('PUBLIC_HOST_JOURNAL_FILE_INVALID');
 const text=fs.readFileSync(filename,'utf8');if(!text.endsWith('\n'))fail('PUBLIC_HOST_JOURNAL_INCOMPLETE');
 let previous='0'.repeat(64),sequence=0;
 for(const line of text.trimEnd().split('\n')){
  let row;try{row=JSON.parse(line);}catch{fail('PUBLIC_HOST_JOURNAL_INVALID');}
  const {sha256,...entry}=row;
  if(Object.keys(row).sort().join(',')!=='at,event,fields,previousSha256,sequence,sha256'||entry.sequence!==++sequence||entry.previousSha256!==previous||
   !/^[A-Z][A-Z0-9_]{0,63}$/.test(entry.event)||!Number.isFinite(Date.parse(entry.at))||sha256!==digest(entry))fail('PUBLIC_HOST_JOURNAL_CHAIN_INVALID');
  safeFields(entry.fields);previous=sha256;
 }
 return {entries:sequence,lastSha256:previous,fileSha256:digest(text)};
}
// Atomic directory creation prevents two host publishers from proceeding. A
// crash deliberately leaves this new lease for manual review; old locks are
// never adopted, cleared or edited. Every side effect gets durable intent first.
export function acquireHostReleaseLease({lockDirectory,recordDirectory,bindingSha256}){
 if(!id(bindingSha256))fail('PUBLIC_HOST_BINDING_REQUIRED');
 const lock=newPath(lockDirectory),record=newPath(recordDirectory);
 if(lock===record||path.relative(lock,record)===''||!path.relative(lock,record).startsWith('..')||!path.relative(record,lock).startsWith('..'))fail('PUBLIC_HOST_SEPARATE_PATHS_REQUIRED');
 const owner={schemaVersion:'agent-public-host-lease-v1',owner:randomUUID(),bindingSha256};
 fs.mkdirSync(lock,{mode:0o700});let fd,poisoned=false,closed=false,expected='',sequence=0,previous='0'.repeat(64);
 const ownerFile=path.join(lock,'owner.private.json'),ownerBytes=JSON.stringify(owner)+'\n';
 try{fs.writeFileSync(ownerFile,ownerBytes,{flag:'wx',mode:0o600});fs.mkdirSync(record,{mode:0o700});fd=fs.openSync(path.join(record,'events.private.jsonl'),'wx',0o600);}
 catch{if(fd!==undefined)fs.closeSync(fd);fail('PUBLIC_HOST_PREPARATION_INCOMPLETE');}
 const events=path.join(record,'events.private.jsonl');
 function assertHeld(){
  if(poisoned||closed)fail('PUBLIC_HOST_LEASE_REVIEW_REQUIRED');
  try{
   if(fs.lstatSync(lock).isSymbolicLink()||fs.lstatSync(ownerFile).isSymbolicLink()||fs.readFileSync(ownerFile,'utf8')!==ownerBytes||
    fs.lstatSync(events).isSymbolicLink()||fs.lstatSync(events).nlink!==1||fs.readFileSync(events,'utf8')!==expected)fail('PUBLIC_HOST_LEASE_CHANGED');
   const actual=fs.statSync(events),opened=fs.fstatSync(fd);if(actual.dev!==opened.dev||actual.ino!==opened.ino)fail('PUBLIC_HOST_LEASE_CHANGED');
  }catch{poisoned=true;fail('PUBLIC_HOST_LEASE_REVIEW_REQUIRED');}
  return true;
 }
 function append(event,data={}){
  assertHeld();if(!/^[A-Z][A-Z0-9_]{0,63}$/.test(event))fail('PUBLIC_HOST_JOURNAL_EVENT_INVALID');safeFields(data);
  const entry={sequence:sequence+1,previousSha256:previous,at:new Date().toISOString(),event,fields:data},sha256=digest(entry),text=JSON.stringify({...entry,sha256})+'\n';
  try{const bytes=Buffer.from(text);let n=0;while(n<bytes.length){const written=fs.writeSync(fd,bytes,n,bytes.length-n);if(written<1)fail('PUBLIC_HOST_JOURNAL_WRITE_INCOMPLETE');n+=written;}fs.fsyncSync(fd);}
  catch{poisoned=true;fail('PUBLIC_HOST_JOURNAL_WRITE_UNCERTAIN');}
  sequence++;previous=sha256;expected+=text;
 }
 append('LEASE_ACQUIRED',{bindingSha256});
 return Object.freeze({record,lock,events,assertHeld,append,
  review(code){if(!poisoned&&!closed){try{append('MANUAL_REVIEW_REQUIRED',{code});}finally{poisoned=true;}}},
  // A caller must finish its own full protocol before releasing. This is never
  // called automatically on exception and cannot release a poisoned lease.
  finish(){assertHeld();append('LEASE_FINISHED');fs.closeSync(fd);closed=true;fs.unlinkSync(ownerFile);fs.rmdirSync(lock);return verifyHostJournal(events);},
  abandon(){if(!closed){fs.closeSync(fd);closed=true;}},
 });
}
export function hostBarrierDocker(args){
 const read=args[0]==='inspect'&&args.length>1&&args.slice(1).every(id);
 const inventory=canonical(args)===canonical(['ps','-aq','--no-trunc']);
 const mutation=(args[0]==='stop'&&args.length===4&&args[1]==='--time'&&args[2]==='30'&&id(args[3]))||
  (args[0]==='pause'&&args.length===2&&id(args[1]));
 if(!read&&!inventory&&!mutation)fail('PUBLIC_HOST_OPERATION_REFUSED');
 const result=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:8*1024**2});
 if(result.status!==0)fail('PUBLIC_HOST_OPERATION_UNCERTAIN');return result.stdout;
}
// This component establishes a host barrier only. It never starts/recreates
// containers or opens admission, and it never guesses whether an interrupted
// operation took effect. Quiescence/backup/promotion are separate requirements.
export function createHostWriterBarrier({roles,retainedWriters,protectedContainers,inputFiles=[],lease,fence,run=hostBarrierDocker}){
 const names=['api','executor','qq','web'];
 if(!Array.isArray(roles)||roles.length!==4||roles.map(r=>r.role).sort().join(',')!==names.join(',')||!Array.isArray(retainedWriters)||!Array.isArray(protectedContainers)||!lease?.assertHeld||!fence?.assertHeld)fail('PUBLIC_HOST_SCOPE_REQUIRED');
 const entries=[...roles.map(r=>({...r.original,role:r.role,kind:'role'})),...retainedWriters.map(r=>({...r,role:'retained-writer',kind:'retained'})),...protectedContainers.map(r=>({...r,role:'protected',kind:'protected'}))];
 if(entries.some(r=>!id(r.id)||typeof r.fingerprint!=='string')||new Set(entries.map(r=>r.id)).size!==entries.length||entries.filter(r=>r.kind!=='protected').some(r=>!r.running||r.paused))fail('PUBLIC_HOST_SCOPE_INVALID');
 const expected=new Map(entries.map(r=>[r.id,{running:r.running,paused:r.paused}]));let state='new',busy=false;
 const check=async()=>{
  lease.assertHeld();await fence.assertHeld();for(const file of inputFiles)verifyFileReceipt(file);
  const ids=(await run(['ps','-aq','--no-trunc'])).trim().split(/\s+/).filter(Boolean).sort();
  if(canonical(ids)!==canonical(entries.map(r=>r.id).sort()))fail('PUBLIC_HOST_INVENTORY_CHANGED');
  const current=JSON.parse(await run(['inspect',...entries.map(r=>r.id)]));if(!Array.isArray(current)||current.length!==entries.length)fail('PUBLIC_HOST_INVENTORY_INVALID');
  for(const entry of entries){const c=current.find(c=>c.Id===entry.id);if(!c)fail('PUBLIC_HOST_IDENTITY_CHANGED');const now=containerReceipt(c),wanted=expected.get(entry.id);
   if(now.fingerprint!==entry.fingerprint||now.name!==entry.name||now.image!==entry.image||now.startedAt!==entry.startedAt||now.restarts!==entry.restarts||now.running!==wanted.running||now.paused!==wanted.paused)fail('PUBLIC_HOST_IDENTITY_CHANGED');
  }
  return current;
 };
 const perform=async(action,entry)=>{
  await check();lease.append('OPERATION_INTENT',{action,role:entry.role,targetId:entry.id});
  await run(action==='stop'?['stop','--time','30',entry.id]:[action,entry.id]);
  // No following operation is admitted before the prior command is observed.
  const wanted=expected.get(entry.id);if(action==='stop')wanted.running=false;else wanted.paused=action==='pause';
  const current=await check(),now=current.find(c=>c.Id===entry.id);
  if(action==='stop'&&now.State.ExitCode!==0)fail('PUBLIC_HOST_UNCLEAN_STOP_REVIEW_REQUIRED');
  lease.append('OPERATION_OBSERVED',{action,role:entry.role,targetId:entry.id});
 };
 const guard=async fn=>{
  // Reserve this barrier before the first await. A second caller must neither
  // repeat a lifecycle command nor consume the same one-way ownership transfer.
  // Refusing that caller does not poison the operation already in progress.
  if(busy)fail('PUBLIC_HOST_CONCURRENT_OPERATION_REFUSED');busy=true;
  try{return await fn();}
  catch(error){state='review';lease.review(/^[A-Z][A-Z0-9_]{0,99}$/.test(error.code??'')?error.code:'PUBLIC_HOST_BARRIER_REVIEW_REQUIRED');throw error;}
  finally{busy=false;}
 };
 return Object.freeze({
  establish:()=>guard(async()=>{
   if(state!=='new')fail('PUBLIC_HOST_NO_AUTOMATIC_RETRY');await check();
   for(const role of ['qq','web','api','executor'])await perform('stop',entries.find(r=>r.kind==='role'&&r.role===role));
   for(const entry of entries.filter(r=>r.kind==='retained'))await perform('pause',entry);
   await check();lease.append('HOST_BARRIER_ESTABLISHED',{count:entries.filter(r=>r.kind==='retained').length});state='established';
   return {established:true,stoppedRoles:4,pausedRetainedWriters:retainedWriters.length,quiescenceStillRequired:true,oldTasksRetried:false};
  }),
  assertHeld:()=>guard(async()=>{if(state!=='established')fail('PUBLIC_HOST_BARRIER_NOT_ESTABLISHED');await check();return {held:true};}),
  // Explicit one-way ownership transfer after backup/quiescence. The old
  // barrier can no longer be reused to validate a changing role inventory.
  transfer:()=>guard(async()=>{
   if(state!=='established')fail('PUBLIC_HOST_BARRIER_NOT_ESTABLISHED');const containers=await check();
   lease.append('HOST_BARRIER_TRANSFERRED',{count:4});state='transferred';
   return {containers,inputFiles:structuredClone(inputFiles),roles:roles.map(r=>({role:r.role,id:r.original.id})),retainedWriterIds:retainedWriters.map(r=>r.id),protectedIds:protectedContainers.map(r=>r.id)};
  }),
  // There is intentionally no automatic unpause/finally path. A later full
  // promotion/rollback controller must explicitly validate the new inventory.
  get state(){return state;},
 });
}
