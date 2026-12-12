// Full logical backup -> new network-none container -> redump comparison.
// Source operations are SELECT and pg_dump only. No application is started.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import {pathToFileURL} from 'node:url';
import {fail,sha,fileHash,docker,inspect,json,writeNew,sql,sqlJSON,dbIdentifier,wait,context,newRecord,safeError} from './agent-recovery-drill-common.mjs';
import {normalizeNamedTableChecks,CHECK_NORMALIZATION_VERSION} from './agent-restore-check-normalization.mjs';

export async function dumpFingerprint(file,{normalizeChecks=false}={}) {
  const schema=crypto.createHash('sha256'),tables=[],sequences=[];let copy=null,rows=[],bytes=0,schemaText='';
  const flush=()=>{rows.sort();tables.push({copy,rows:rows.length,sha256:sha(rows.join('\n'))});copy=null;rows=[];};
  for await(const line of readline.createInterface({input:fs.createReadStream(file),crlfDelay:Infinity})) {
    bytes+=Buffer.byteLength(line)+1; if(bytes>2*1024**3) fail('DUMP_COMPARISON_LIMIT_EXCEEDED');
    if(copy!==null) { if(line==='\\.') flush();else { rows.push(sha(line));if(rows.length>5000000) fail('TABLE_COMPARISON_LIMIT_EXCEEDED'); } continue; }
    if(/^COPY .+ FROM stdin;$/.test(line)) { copy=line;continue; }
    if(/^SELECT pg_catalog\.setval\(/.test(line)) { sequences.push(line);continue; }
    // Only pg_dump/pg_restore's nondeterministic envelope is discarded.
    if(/^-- (?:Started on |Completed on )/.test(line)||/^\\(?:un)?restrict [A-Za-z0-9]+$/.test(line)) continue;
    schema.update(line+'\n');
    if(normalizeChecks){schemaText+=line+'\n';if(schemaText.length>32*1024*1024)fail('SCHEMA_NORMALIZATION_LIMIT');}
  }
  if(copy!==null) fail('TRUNCATED_COPY_DATA');
  tables.sort((a,b)=>a.copy.localeCompare(b.copy));sequences.sort();
  if(new Set(tables.map(t=>t.copy)).size!==tables.length) fail('DUPLICATE_COPY_TABLE');
  const normalized=normalizeChecks?normalizeNamedTableChecks(schemaText):null;
  return {schemaSha256:schema.digest('hex'),tables,sequences,rows:tables.reduce((n,t)=>n+t.rows,0),
    ...(normalized?{checkNormalization:{version:CHECK_NORMALIZATION_VERSION,schemaSha256:sha(normalized.normalizedSQL),checkCount:normalized.normalizedCheckCount}}:{})};
}
export function compareDumps(before,after,{allowCheckNormalization=false}={}) {
  const a=before.checkNormalization,b=after.checkNormalization;
  const equivalent=allowCheckNormalization&&a?.version===CHECK_NORMALIZATION_VERSION&&b?.version===CHECK_NORMALIZATION_VERSION
    &&Number.isSafeInteger(a.checkCount)&&a.checkCount>=0&&a.checkCount===b.checkCount&&/^[a-f0-9]{64}$/.test(a.schemaSha256??'')&&a.schemaSha256===b.schemaSha256;
  return (before.schemaSha256===after.schemaSha256||equivalent)&&before.rows===after.rows&&JSON.stringify(before.tables)===JSON.stringify(after.tables)&&JSON.stringify(before.sequences)===JSON.stringify(after.sequences);
}
export async function verifyExistingApiRestore(directory,{validateFile=()=>{}}={}) {
  const get=name=>{const f=path.join(directory,name);validateFile(f);return f;};
  const backup=json(get('api-backup.json')),dump=get('api.dump'),redump=get('api-restored.dump'),pin=json(get('api-comparison.private.json'));
  if(backup.sha256!==fileHash(dump)||backup.bytes!==fs.statSync(dump).size)fail('PRIOR_API_BACKUP_CHANGED');
  const original=get('api-original.private.sql'),restored=get('api-restored.private.sql');
  const a=await dumpFingerprint(original),b=await dumpFingerprint(restored);
  if(JSON.stringify(a)!==JSON.stringify(pin.original)||JSON.stringify(b)!==JSON.stringify(pin.restored))fail('PRIOR_RESTORE_EVIDENCE_CHANGED');
  const x=await dumpFingerprint(original,{normalizeChecks:true}),y=await dumpFingerprint(restored,{normalizeChecks:true});
  if(!compareDumps(x,y,{allowCheckNormalization:true}))fail('PRIOR_API_RESTORE_STILL_MISMATCHED');
  return {database:'api',backup,restoredDumpSha256:fileHash(redump),fullLogicalRestore:true,tableDataCompared:x.tables.length,rowsCompared:x.rows,
    sequenceStatesCompared:x.sequences.length,strictSchemaMatched:a.schemaSha256===b.schemaSha256,checkNormalizationVersion:CHECK_NORMALIZATION_VERSION,
    normalizedSchemaMatched:x.checkNormalization.schemaSha256===y.checkNormalization.schemaSha256,normalizedCheckCount:x.checkNormalization.checkCount,
    schemaOwnerAclAndOtherSQLMatched:true,allCopyDataMatched:true,priorEvidenceReused:true,priorRecord:directory,
    oldFailureRecordRetained:true,originalTargetRestarted:false,applicationStarted:false,oldTasksRetried:false,roleCredentialsRestored:false};
}
function outputFile(file,args,timeout=600000) {
  const fd=fs.openSync(file,'wx',0o600);
  try { docker(args,{encoding:null,stdio:['ignore',fd,'pipe'],timeout}); }
  finally { fs.closeSync(fd); }
}
function inputFile(file,args,timeout=600000) {
  const fd=fs.openSync(file,'r');
  try { docker(args,{encoding:null,stdio:[fd,'ignore','pipe'],timeout}); }
  finally { fs.closeSync(fd); }
}
const quoteRole=v=>{if(typeof v!=='string'||v.length<1||v.length>63||/[\x00-\x1f]/.test(v)) fail('ROLE_NAME_INVALID');return '"'+v.replaceAll('"','""')+'"';};
export async function restoreOne({source,directory,label,inspectSource=inspect,targetBootstrapUser=source.user,operationTimeoutMilliseconds=600000,onTargetCreated=()=>{}}) {
  if(!['api','qq'].includes(label)||!Number.isSafeInteger(operationTimeoutMilliseconds)||operationTimeoutMilliseconds<1000||operationTimeoutMilliseconds>1800000||typeof onTargetCreated!=='function')fail('RESTORE_OPERATION_OPTIONS_INVALID');
  dbIdentifier(source.user);dbIdentifier(source.database);dbIdentifier(targetBootstrapUser);
  if(['postgres','template0','template1'].includes(source.database)) fail('APPLICATION_DATABASE_REQUIRED');
  const c=inspectSource(source.container);
  if(!c.State.Running||!/^sha256:[a-f0-9]{64}$/.test(c.Image)) fail('SOURCE_POSTGRES_IDENTITY_REQUIRED');
  const version=Number(sql(source,"SELECT current_setting('server_version_num')"));
  if(![16,17].includes(Math.floor(version/10000))) fail('SOURCE_POSTGRES_MAJOR_UNSUPPORTED');
  const size=Number(sql(source,'SELECT pg_database_size(current_database())'));
  const space=fs.statfsSync(directory);if(!Number.isSafeInteger(size)||space.bavail*space.bsize<size*5+1073741824) fail('RESTORE_DISK_SPACE_REQUIRED');
  if(process.platform==='linux') {
    const dockerRoot=docker(['info','--format','{{.DockerRootDir}}']),volumeSpace=fs.statfsSync(dockerRoot);
    if(volumeSpace.bavail*volumeSpace.bsize<size*5+1073741824) fail('DOCKER_VOLUME_DISK_SPACE_REQUIRED');
  }
  const names=sqlJSON(source,"SELECT json_agg(rolname ORDER BY rolname) FROM pg_roles WHERE rolname !~ '^pg_'"),
    databaseMeta=sqlJSON(source,"SELECT row_to_json(t) FROM (SELECT pg_encoding_to_char(encoding) AS encoding,datcollate,datctype,pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname=current_database()) t");
  if(databaseMeta.encoding!=='UTF8'||!names.includes(source.user)) fail('DATABASE_ENCODING_OR_OWNER_REVIEW_REQUIRED');
  if(targetBootstrapUser!==source.user&&names.includes(targetBootstrapUser))fail('NEW_TARGET_BOOTSTRAP_ROLE_REQUIRED');
  const id=crypto.randomBytes(8).toString('hex'),name='agent-restore-drill-'+label+'-'+id,volume=name+'-data',
    dump=path.join(directory,label+'.dump'),redump=path.join(directory,label+'-restored.dump'),
    firstSQL=path.join(directory,label+'-original.private.sql'),secondSQL=path.join(directory,label+'-restored.private.sql'),
    credentials=path.join(directory,label+'-target.private.env');
  // New target authentication only. Production credentials are never copied.
  fs.writeFileSync(credentials,'POSTGRES_USER='+targetBootstrapUser+'\nPOSTGRES_PASSWORD='+crypto.randomBytes(32).toString('hex')+'\nPOSTGRES_DB=postgres\n',{flag:'wx',mode:0o600});
  const startedAt=new Date().toISOString();
  outputFile(dump,['exec',source.container,'pg_dump','-U',source.user,'-d',source.database,'--format=custom','--lock-wait-timeout=5s'],operationTimeoutMilliseconds);
  if(inspectSource(source.container).Id!==c.Id||fileHash(dump).length!==64) fail('SOURCE_CHANGED_DURING_BACKUP');
  const backup={sha256:fileHash(dump),bytes:fs.statSync(dump).size,startedAt,completedAt:new Date().toISOString()};
  writeNew(path.join(directory,label+'-backup.json'),backup);
  if(docker(['ps','-a','--filter','name=^/'+name+'$','-q'])||docker(['volume','ls','--filter','name=^'+volume+'$','-q'])) fail('TARGET_ALREADY_EXISTS');
  docker(['volume','create','--label','codex.restore-drill='+id,volume]);
  if(JSON.parse(docker(['volume','inspect',volume]))[0].Labels?.['codex.restore-drill']!==id) fail('NEW_VOLUME_OWNER_MISMATCH');
  let targetId=null,phase='create-target';
  try {
    targetId=docker(['create','--name',name,'--label','codex.restore-drill='+id,'--network','none','--restart','no','--memory','512m','--cpus','0.5','--pids-limit','256','--env-file',credentials,'--mount','type=volume,source='+volume+',target=/var/lib/postgresql/data','--pull','never',c.Image]);
    const created=inspect(targetId);
    if(created.Id!==targetId||created.Name!=='/'+name||created.State.Running||created.Image!==c.Image||created.HostConfig.NetworkMode!=='none'||created.HostConfig.RestartPolicy?.Name!=='no'||Object.keys(created.HostConfig.PortBindings??{}).length||created.Config.Labels['codex.restore-drill']!==id||created.Mounts.length!==1||created.Mounts[0].Name!==volume||created.Mounts[0].Destination!=='/var/lib/postgresql/data'||created.Mounts[0].RW!==true)fail('TARGET_ISOLATION_FAILED');
    await onTargetCreated(Object.freeze({id:targetId,name,volume,sourceImage:c.Image,ownershipLabel:id,network:'none',publishedPorts:0}));phase='start-target';
    docker(['start',targetId]);let ready=false;
    // TCP is disabled during the image entrypoint's temporary init server.
    for(let i=0;i<90;i++) { try { docker(['exec',targetId,'pg_isready','-h','127.0.0.1','-U',targetBootstrapUser,'-d','postgres']);ready=true;break; }catch { await wait(1000); } }
    if(!ready) fail('ISOLATED_POSTGRES_NOT_READY');
    const target=inspect(targetId);
    if(target.Name!=='/'+name||target.Image!==c.Image||target.HostConfig.NetworkMode!=='none'||target.HostConfig.RestartPolicy?.Name!=='no'||Object.keys(target.HostConfig.PortBindings??{}).length||target.Config.Labels['codex.restore-drill']!==id||target.Mounts.length!==1||target.Mounts[0].Name!==volume||target.Mounts[0].Destination!=='/var/lib/postgresql/data'||target.Mounts[0].RW!==true) fail('TARGET_ISOLATION_FAILED');
    const psql=statement=>docker(['exec',targetId,'psql','-X','-v','ON_ERROR_STOP=1','-U',targetBootstrapUser,'-d','postgres','-c',statement]);
    for(const role of names) if(role!==targetBootstrapUser) psql('CREATE ROLE '+quoteRole(role)+' NOLOGIN');
    // --create preserves database-level locale/provider, owner, ACL, comments
    // and per-database settings too. It can only create inside this new target.
    // --create cannot be combined with --single-transaction; a partial failed
    // target is stopped and retained, never promoted or retried.
    phase='restore-archive';inputFile(dump,['exec','-i',targetId,'pg_restore','-U',targetBootstrapUser,'-d','postgres','--create','--exit-on-error'],operationTimeoutMilliseconds);
    phase='redump-restored';outputFile(redump,['exec',targetId,'pg_dump','-U',targetBootstrapUser,'-d',source.database,'--format=custom'],operationTimeoutMilliseconds);
    phase='decode-archives';
    for(const [input,output] of [[dump,firstSQL],[redump,secondSQL]]) {
      const inputFd=fs.openSync(input,'r'),outputFd=fs.openSync(output,'wx',0o600);
      try { docker(['exec','-i',targetId,'pg_restore','--create','--file=-'],{encoding:null,stdio:[inputFd,outputFd,'pipe'],timeout:operationTimeoutMilliseconds}); }
      finally { fs.closeSync(inputFd);fs.closeSync(outputFd); }
    }
    const a=await dumpFingerprint(firstSQL,{normalizeChecks:true}),b=await dumpFingerprint(secondSQL,{normalizeChecks:true}),matched=compareDumps(a,b,{allowCheckNormalization:true});
    writeNew(path.join(directory,label+'-comparison.private.json'),{original:a,restored:b,matched,comparisonVersion:CHECK_NORMALIZATION_VERSION});
    if(!matched) fail('FULL_RESTORE_CONTENT_MISMATCH');
    if(fileHash(dump)!==backup.sha256) fail('BACKUP_CHANGED_DURING_RESTORE');
    return {database:label,sourceMajor:Math.floor(version/10000),sourceImage:c.Image,backup,
      target:name,volume,network:'none',publishedPorts:0,fullLogicalRestore:true,
      tableDataCompared:a.tables.length,rowsCompared:a.rows,sequenceStatesCompared:a.sequences.length,
      schemaOwnerAclAndOtherSQLMatched:true,allCopyDataMatched:true,retainedBackup:true,
      strictSchemaMatched:a.schemaSha256===b.schemaSha256,normalizedSchemaMatched:a.checkNormalization.schemaSha256===b.checkNormalization.schemaSha256,
      checkNormalizationVersion:CHECK_NORMALIZATION_VERSION,normalizedCheckCount:a.checkNormalization.checkCount,
      distinctTargetBootstrapUser:targetBootstrapUser!==source.user,
      operationTimeoutMilliseconds,applicationStarted:false,oldTasksRetried:false,roleCredentialsRestored:false};
  } catch(error) {
    const e=error instanceof Error?error:Error('RESTORE_OPERATION_FAILED');e.restorePhase=phase;throw e;
  } finally {
    // Never stop a pre-existing object or remove any data. Failed targets remain for review.
    if(targetId) { const t=inspect(targetId);if(t.Id!==targetId||t.Config.Labels?.['codex.restore-drill']!==id) fail('OWNED_TARGET_IDENTITY_CHANGED');if(t.State.Running) docker(['stop','--time','20',targetId]); }
  }
}

export async function main(argv=process.argv.slice(2)) {
  const [mode,reportFile,priorRecord]=argv;if(!['plan','restore-isolated','complete-existing-api'].includes(mode)) fail('EXPLICIT_RESTORE_MODE_REQUIRED');
  const ctx=await context(reportFile);ctx.assertPreserved();
  const availableKB=Number(fs.readFileSync('/proc/meminfo','utf8').match(/^MemAvailable:\s+(\d+) kB$/m)?.[1]);
  if(!Number.isFinite(availableKB)||availableKB<1048576) fail('ONE_GIB_AVAILABLE_HOST_MEMORY_REQUIRED');
  const plan={result:'ISOLATED_RESTORE_PLAN_READY',sources:['api','qq'],newTargetsOnly:true,network:'none',publishedPorts:0,sourceWrites:false,
    oldBackupsRetained:true,onlineServicesRestarted:false,oldTasksRetried:false,crossDatabaseAtomic:false,clusterRoleCredentialsCovered:false,externalVolumesCovered:false};
  if(mode==='plan') return plan;
  let priorApi=null;
  if(mode==='complete-existing-api') {
    if(!/^\/www\/backup\/gamehub\/agent-database-restore-drill-20261203-[A-Za-z0-9]{6}$/.test(priorRecord??''))fail('EXACT_PRIOR_RESTORE_REQUIRED');
    const {privateFile}=await import('./agent-recovery-drill-common.mjs');
    const stopped=json(privateFile(path.join(priorRecord,'stopped.json'))),oldPlan=json(privateFile(path.join(priorRecord,'plan.private.json')));
    if(stopped.code!=='FULL_RESTORE_CONTENT_MISMATCH'||stopped.completedDatabases!==0||stopped.result!=='DATABASE_RESTORE_DRILL_STOPPED')fail('EXACT_PRIOR_API_MISMATCH_REQUIRED');
    if(!Array.isArray(oldPlan.sourceContainers)||oldPlan.sourceContainers.length!==ctx.containers.length
      ||oldPlan.sourceContainers.some(c=>!ctx.containers.some(n=>n.name===c.name&&n.hash===c.hash)))fail('PRODUCTION_CHANGED_SINCE_PRIOR_RESTORE');
    if(fs.existsSync('/www/backup/gamehub/agent-database-restore-completion-20261203.private.json'))fail('COMPLETION_ALREADY_ATTEMPTED_REVIEW_REQUIRED');
    priorApi=await verifyExistingApiRestore(priorRecord,{validateFile:privateFile});ctx.assertPreserved();
  }
  const dir=newRecord('agent-database-restore-drill-20261203-');
  writeNew(path.join(dir,'plan.private.json'),{...plan,createdAt:new Date().toISOString(),sourceContainers:ctx.containers});
  const receipts=priorApi?[priorApi]:[];
  try {
    if(priorApi){writeNew('/www/backup/gamehub/agent-database-restore-completion-20261203.private.json',{record:dir,priorRecord,createdAt:new Date().toISOString()});
      writeNew(path.join(dir,'api-revalidation.private.json'),priorApi);console.log(JSON.stringify({section:'priorApiRestoreRevalidated',...priorApi}));}
    for(const label of priorApi?['qq']:['api','qq']) { ctx.assertPreserved();const r=await restoreOne({source:ctx.db[label],directory:dir,label});receipts.push(r);console.log(JSON.stringify({section:'isolatedDatabaseRestore',...r})); }
    ctx.assertPreserved();
    const result={result:'FULL_LOGICAL_DATABASE_RESTORE_ISOLATED_ACCEPTED',record:dir,databases:receipts,productionPreserved:true,isolatedTargetsStopped:true,
      crossDatabaseAtomic:false,clusterRoleCredentialsCovered:false,externalVolumesCovered:false,applicationFailoverTested:false,onlineServicesRestarted:false,oldTasksRetried:false,modelsInvoked:false,
      checkNormalizationVersion:CHECK_NORMALIZATION_VERSION,priorApiEvidenceReused:!!priorApi,oldFailureRecordRetained:true};
    writeNew(path.join(dir,'receipt.json'),result);return result;
  } catch(e) { const r={result:'DATABASE_RESTORE_DRILL_STOPPED',record:dir,code:safeError(e),completedDatabases:receipts.length,oldBackupsRetained:true,automaticRetry:false};writeNew(path.join(dir,'stopped.json'),r);throw Object.assign(Error(r.code),{summary:r}); }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)
  main().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.log(JSON.stringify(e.summary??{result:'DATABASE_RESTORE_DRILL_STOPPED',code:safeError(e)}));process.exitCode=1;});
