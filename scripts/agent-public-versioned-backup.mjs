// Export only, from pinned source containers. No restore/start/stop/login/retry
// entry point. Archives and failed partial output are always retained privately.
import fs from 'node:fs';import path from 'node:path';import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {canonical,digest,fileReceipt,containerReceipt,metadataDocker} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const dumpScript='IFS= read -r PGPASSWORD || exit 31; export PGPASSWORD; exec pg_dump --no-password --host=127.0.0.1 --port="$3" --username="$1" --dbname="$2" --format=custom';
async function streamed(args,{input,filename,maxBytes,timeoutMilliseconds,spawnProcess=spawn,catalog=false}){
 const child=spawnProcess('docker',args,{windowsHide:true,stdio:['pipe','pipe','pipe']}),hash=createHash('sha256'),stderr=createHash('sha256');
 let bytes=0,head=Buffer.alloc(0),lines=0,entryLines=0,tail='',inputError=false,timedOut=false,fd;
 const exit=new Promise(resolve=>{child.once('error',()=>resolve({error:true}));child.once('close',(code,signal)=>resolve({code,signal}));});
 const timer=setTimeout(()=>{timedOut=true;child.kill();},timeoutMilliseconds);child.stderr.on('data',chunk=>stderr.update(chunk));child.stdin.on('error',()=>{});
 const source=typeof input==='string'?fs.createReadStream(input):null;
 if(source){source.on('error',()=>{inputError=true;child.kill();});source.pipe(child.stdin);}else child.stdin.end(input);
 try{
  if(filename)fd=fs.openSync(filename,'wx',0o600);
  for await(const chunk of child.stdout){
   bytes+=chunk.length;if(bytes>maxBytes)fail('PUBLIC_BACKUP_OUTPUT_LIMIT_EXCEEDED');hash.update(chunk);
   if(head.length<5)head=Buffer.concat([head,chunk]).subarray(0,5);
   if(fd!==undefined){let n=0;while(n<chunk.length){const written=fs.writeSync(fd,chunk,n,chunk.length-n);if(written<1)fail('PUBLIC_BACKUP_WRITE_INCOMPLETE');n+=written;}}
   if(catalog){const split=(tail+chunk.toString('utf8')).split('\n');tail=split.pop();if(tail.length>65536)fail('PUBLIC_BACKUP_CATALOG_INVALID');for(const line of split){lines++;if(/^\d+;\s+\d+\s+\d+\s/.test(line))entryLines++;}}
  }
  const result=await exit;if(result.error||result.code!==0||result.signal||timedOut||inputError)fail('PUBLIC_BACKUP_COMMAND_UNCERTAIN');
  if(fd!==undefined)fs.fsyncSync(fd);
  return {bytes,sha256:hash.digest('hex'),header:head.toString('ascii'),catalogLines:lines,catalogEntries:entryLines,stderrSha256:stderr.digest('hex')};
 }catch(error){child.kill();await exit;throw Object.assign(Error(/^[A-Z0-9_]+$/.test(error.code??'')?error.code:'PUBLIC_BACKUP_COMMAND_UNCERTAIN'),{code:/^[A-Z0-9_]+$/.test(error.code??'')?error.code:'PUBLIC_BACKUP_COMMAND_UNCERTAIN'});}
 finally{
  clearTimeout(timer);
  if(source){source.destroy();if(!source.closed)await new Promise(resolve=>source.once('close',resolve));}
  if(fd!==undefined)fs.closeSync(fd);
 }
}
export async function createVersionedPublicBackup({sources,directory,fence,barrier,assertQuiet,lease,maxBytes=512*1024**2,reserveBytes=5*1024**3,timeoutMilliseconds=300000,readDocker=metadataDocker,spawnProcess=spawn}){
 if(Object.keys(sources??{}).sort().join(',')!=='api,qq'||!fence?.assertHeld||!barrier?.assertHeld||typeof assertQuiet!=='function'||!lease?.append||
  !Number.isSafeInteger(maxBytes)||maxBytes<32||maxBytes>4*1024**3||!Number.isSafeInteger(reserveBytes)||reserveBytes<1024**3||!Number.isSafeInteger(timeoutMilliseconds)||timeoutMilliseconds<1000||timeoutMilliseconds>1800000)fail('PUBLIC_BACKUP_SCOPE_REQUIRED');
 const target=path.join(fs.realpathSync(path.dirname(path.resolve(directory))),path.basename(directory));
 if(fs.existsSync(target))fail('PUBLIC_BACKUP_NEW_DIRECTORY_REQUIRED');
 if(new Set(Object.values(sources).map(s=>s.container?.id)).size!==2)fail('PUBLIC_BACKUP_DISTINCT_SOURCES_REQUIRED');
 for(const source of Object.values(sources))if(!/^[a-f0-9]{64}$/.test(source.container?.id??'')||!/^[_A-Za-z][_A-Za-z0-9]*$/.test(source.database??'')||!/^[_A-Za-z][_A-Za-z0-9]*$/.test(source.user??'')||!Number.isSafeInteger(source.port)||source.port<1||source.port>65535||typeof (source.password??'')!=='string'||/[\0\r\n]/.test(source.password??''))fail('PUBLIC_BACKUP_SOURCE_INVALID');
 const disk=fs.statfsSync(path.dirname(target));if(disk.bavail*disk.bsize<reserveBytes+2*maxBytes)fail('PUBLIC_BACKUP_DISK_RESERVE_REQUIRED');
 const guard=async()=>{
  lease.assertHeld();await fence.assertHeld();await barrier.assertHeld();const quiet=await assertQuiet();
  if(quiet?.clear!==true||quiet.databaseWrites!==false||quiet.hostWriterBarrierRequired!==true)fail('PUBLIC_BACKUP_QUIET_WINDOW_REQUIRED');
  for(const source of Object.values(sources)){const actual=JSON.parse(await readDocker(['inspect',source.container.id]));if(actual.length!==1||canonical(containerReceipt(actual[0]))!==canonical(source.container))fail('PUBLIC_BACKUP_SOURCE_CHANGED');}
 };
 await guard();const startedAt=new Date().toISOString();fs.mkdirSync(target,{mode:0o700});lease.append('BACKUP_SET_INTENT',{bindingSha256:digest(Object.fromEntries(Object.entries(sources).map(([role,s])=>[role,{container:s.container,database:s.database,user:s.user,port:s.port}])))});
 const files={};
 try{
  for(const role of ['api','qq']){
   await guard();const source=sources[role],partial=path.join(target,role+'.dump.partial');
   lease.append('BACKUP_EXPORT_INTENT',{role,targetId:source.container.id});
   const exported=await streamed(['exec','-i',source.container.id,'/bin/sh','-c',dumpScript,'--',source.user,source.database,String(source.port)],{input:Buffer.from((source.password??'')+'\n'),filename:partial,maxBytes,timeoutMilliseconds,spawnProcess});
   if(exported.header!=='PGDMP'||exported.bytes<32)fail('PUBLIC_BACKUP_ARCHIVE_INVALID');
   const catalog=await streamed(['exec','-i',source.container.id,'pg_restore','--list'],{input:partial,maxBytes:8*1024**2,timeoutMilliseconds,spawnProcess,catalog:true});
   if(catalog.catalogEntries<1||catalog.catalogLines<5)fail('PUBLIC_BACKUP_CATALOG_INVALID');await guard();
   const final=path.join(target,role+'.dump');fs.renameSync(partial,final);const receipt=fileReceipt(final);
   if(receipt.bytes!==exported.bytes||receipt.sha256!==exported.sha256)fail('PUBLIC_BACKUP_ARCHIVE_CHANGED');
   files[role]={...receipt,sourceId:source.container.id,sourceImage:source.container.image,catalog:{sha256:catalog.sha256,bytes:catalog.bytes,entries:catalog.catalogEntries}};
   lease.append('BACKUP_EXPORT_OBSERVED',{role,targetId:source.container.id,bindingSha256:receipt.sha256});
  }
  await guard();const completedAt=new Date().toISOString();if(Date.parse(completedAt)<Date.parse(startedAt))fail('PUBLIC_BACKUP_CLOCK_REVIEW_REQUIRED');
  const result={schemaVersion:'agent-public-versioned-backup-v1',startedAt,completedAt,files,crossDatabaseAtomic:false,archivesOnly:true,restoreTested:false,oldBackupsRetained:true,sourceWrites:false,oldTasksRetried:false};
  const receiptFile=path.join(target,'backup.private.json');fs.writeFileSync(receiptFile,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
  lease.append('BACKUP_SET_PINNED',{bindingSha256:fileReceipt(receiptFile).sha256});
  return {directory:target,receiptFile,receiptSha256:fileReceipt(receiptFile).sha256,backups:2,catalogsReadable:true,crossDatabaseAtomic:false,restoreTested:false};
 }catch(error){lease.review(/^[A-Z][A-Z0-9_]{0,99}$/.test(error.code??'')?error.code:'PUBLIC_BACKUP_REVIEW_REQUIRED');throw error;}
}
export function verifyVersionedPublicBackup({directory,receiptSha256,now=Date.now(),maximumAgeSeconds=900}){
 if(!/^[a-f0-9]{64}$/.test(receiptSha256??'')||!Number.isFinite(now)||!Number.isSafeInteger(maximumAgeSeconds)||maximumAgeSeconds<1||maximumAgeSeconds>3600)fail('PUBLIC_BACKUP_PIN_REQUIRED');
 const resolved=path.resolve(directory),real=fs.realpathSync(resolved);if(real!==resolved)fail('PUBLIC_BACKUP_DIRECTORY_CHANGED');
 const receiptFile=path.join(real,'backup.private.json'),stat=fs.lstatSync(receiptFile);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>65536||fileReceipt(receiptFile).sha256!==receiptSha256)fail('PUBLIC_BACKUP_RECEIPT_CHANGED');
 const receipt=JSON.parse(fs.readFileSync(receiptFile));
 if(receipt.schemaVersion!=='agent-public-versioned-backup-v1'||Object.keys(receipt.files??{}).sort().join(',')!=='api,qq'||receipt.crossDatabaseAtomic!==false||receipt.sourceWrites!==false)fail('PUBLIC_BACKUP_RECEIPT_INVALID');
 const start=Date.parse(receipt.startedAt),end=Date.parse(receipt.completedAt);
 if(!Number.isFinite(start)||!Number.isFinite(end)||start>end||end>now||now-start>maximumAgeSeconds*1000)fail('PUBLIC_BACKUP_FRESH_SET_REQUIRED');
 for(const role of ['api','qq']){const prior=receipt.files[role],file=path.join(real,role+'.dump'),s=fs.lstatSync(file);
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||prior.path!==file||prior.realPath!==file||prior.catalog?.entries<1||canonical(fileReceipt(file))!==canonical(Object.fromEntries(['path','realPath','bytes','sha256'].map(k=>[k,prior[k]]))))fail('PUBLIC_BACKUP_CONTENT_CHANGED');
 }
 return {fresh:true,backups:2,catalogsReadableAtCreation:true,crossDatabaseAtomic:false,restoreTested:false,sourceWrites:false};
}
