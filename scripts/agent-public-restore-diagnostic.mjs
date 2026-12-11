// Read already generated failed-restore evidence. No restore, database query,
// acceptance override, login action or service mutation is exposed here.
import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {inspectRestoreEvidence,normalizedCheckEvidence,compareCheckEvidence} from './agent-public-restore-evidence.mjs';
import {dumpFingerprint} from './agent-public-logical-restore.mjs';
import {digest,canonical,fileReceipt,verifyFileReceipt,metadataDocker} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});},safe=e=>/^[A-Z][A-Z0-9_]{0,99}$/.test(e?.code??'')?e.code:'PUBLIC_RESTORE_DIAGNOSTIC_READ_FAILED';
// Compatible with the identity captured by the historical restore record;
// only its pure digest contract is retained, not its dated host context.
export function restoreSourceIdentity(c){return digest(JSON.stringify({id:c.Id,image:c.Image,started:c.State.StartedAt,running:c.State.Running,restarts:c.RestartCount,config:c.Config,host:c.HostConfig,mounts:c.Mounts,networks:c.NetworkSettings.Networks}));}
function directory(value){const dir=path.resolve(value);if(fs.realpathSync(dir)!==dir||!fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink())fail('PUBLIC_RESTORE_DIAGNOSTIC_DIRECTORY_INVALID');return dir;}
function regular(file){const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||fs.realpathSync(file)!==file||s.size>(file.endsWith('.sql')?2*1024**3:8*1024**2)||process.platform!=='win32'&&(s.uid!==process.getuid()||(s.mode&0o077)))fail('PUBLIC_RESTORE_DIAGNOSTIC_PRIVATE_FILE_REQUIRED');return fileReceipt(file);}
export async function diagnosePublicRestoreMismatch({record,run=metadataDocker}){
 const dir=directory(record),receipts=new Map(),validateFile=file=>{if(path.dirname(file)!==dir)fail('PUBLIC_RESTORE_DIAGNOSTIC_PATH_ESCAPE');const r=regular(file),old=receipts.get(file);if(old&&canonical(old)!==canonical(r))fail('PUBLIC_RESTORE_DIAGNOSTIC_EVIDENCE_CHANGED');receipts.set(file,r);};
 const readJSON=file=>{validateFile(file);return JSON.parse(fs.readFileSync(file));},plan=readJSON(path.join(dir,'plan.private.json'));
 if(!Array.isArray(plan.sourceContainers)||!plan.sourceContainers.length||plan.sourceContainers.length>256||new Set(plan.sourceContainers.map(c=>c.name)).size!==plan.sourceContainers.length||plan.sourceContainers.some(c=>!/^[-A-Za-z0-9_.]{1,128}$/.test(c.name??'')||c.name.startsWith('-')||!/^[a-f0-9]{64}$/.test(c.hash??'')))fail('PUBLIC_RESTORE_DIAGNOSTIC_SOURCE_SCOPE_REQUIRED');
 const assertSourcesPreserved=()=>{for(const original of plan.sourceContainers){const rows=JSON.parse(run(['inspect',original.name]));if(!Array.isArray(rows)||rows.length!==1||rows[0].Name!=='/'+original.name||restoreSourceIdentity(rows[0])!==original.hash)fail('PUBLIC_RESTORE_DIAGNOSTIC_SOURCE_CHANGED');}for(const r of receipts.values())verifyFileReceipt(r);};
 assertSourcesPreserved();
 const result=await inspectRestoreEvidence(dir,{readJSON,validateFile});
 for(const comparison of result.comparisons){
  const name=comparison.database,pin=readJSON(path.join(dir,name+'-comparison.private.json')),original=path.join(dir,name+'-original.private.sql'),restored=path.join(dir,name+'-restored.private.sql');validateFile(original);validateFile(restored);
  const freshOriginal=await dumpFingerprint(original),freshRestored=await dumpFingerprint(restored);
  if(canonical(freshOriginal)!==canonical(pin.original)||canonical(freshRestored)!==canonical(pin.restored))fail('PUBLIC_RESTORE_DIAGNOSTIC_SAVED_FINGERPRINT_CHANGED');
  const a=await normalizedCheckEvidence(original),b=await normalizedCheckEvidence(restored);if(a.rawSchemaSha256!==pin.original.schemaSha256||b.rawSchemaSha256!==pin.restored.schemaSha256)fail('PUBLIC_RESTORE_DIAGNOSTIC_SCHEMA_EXTRACTION_CHANGED');
  comparison.booleanCheckNormalization={...compareCheckEvidence(a,b),allRowAndSequenceFingerprintsRecomputed:true,privateEvidenceMatchesSavedFingerprints:true};
 }
 assertSourcesPreserved();return {...result,sourceContainerIdentitiesUnchangedSinceRestoreStart:true,sourceScopeCount:plan.sourceContainers.length,allInputFilesUnchanged:true,sourceDatabaseRead:false,acceptanceOverride:false};
}
export function publicMismatchDiagnosticShell({record,runtime=process.execPath,toolDirectory=import.meta.dirname}){
 const dir=directory(record),tool=path.resolve(toolDirectory),files=[path.resolve(runtime),...['agent-public-restore-diagnostic.mjs','agent-public-restore-evidence.mjs','agent-public-logical-restore.mjs','agent-public-restore-io.mjs','agent-public-release-common.mjs','agent-restore-check-normalization.mjs'].map(f=>path.join(tool,f))],pins=files.map(fileReceipt);
 if(files.some(f=>/[\0\r\n]/.test(f))||/[\0\r\n]/.test(dir))fail('PUBLIC_RESTORE_DIAGNOSTIC_SHELL_PATH_INVALID');
 const quote=value=>"'"+value.replaceAll("'","'\\''")+"'",checks=pins.map(r=>"printf '%s  %s\\n' "+quote(r.sha256)+' '+quote(r.path)+' | sha256sum --check --status -').join('\n');
 return '#!/usr/bin/env bash\nset -euo pipefail\numask 077\n'+checks+'\nnice -n 10 '+quote(files[0])+" --input-type=module <<'RESTORE_MISMATCH_READONLY'\n"+
  "import {pathToFileURL} from 'node:url';\ntry {const {diagnosePublicRestoreMismatch}=await import(pathToFileURL("+JSON.stringify(path.join(tool,'agent-public-restore-diagnostic.mjs'))+").href);console.log(JSON.stringify(await diagnosePublicRestoreMismatch({record:"+JSON.stringify(dir)+"})));}catch(e) {const code=/^PUBLIC_[A-Z0-9_]{1,90}$/.test(e?.code??'')?e.code:'PUBLIC_RESTORE_DIAGNOSTIC_READ_FAILED';console.log(JSON.stringify({result:'PUBLIC_RESTORE_DIAGNOSTIC_READ_FAILED',code,targetsStarted:false,restoreRepeated:false,tasksRetried:false,rawSQLOrDataOrCredentialsPrinted:false}));process.exitCode=1;}\nRESTORE_MISMATCH_READONLY\n";
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 try{const [command,record,output]=process.argv.slice(2);if(command==='diagnose'&&process.argv.length===4)console.log(JSON.stringify(await diagnosePublicRestoreMismatch({record})));else if(command==='shell'&&process.argv.length===5){fs.writeFileSync(output,publicMismatchDiagnosticShell({record}),{flag:'wx',mode:0o600});console.log(JSON.stringify({result:'PUBLIC_RESTORE_DIAGNOSTIC_SHELL_PREPARED',file:fileReceipt(output),commandsExecuted:false}));}else fail('PUBLIC_RESTORE_DIAGNOSTIC_ARGUMENTS_REQUIRED');}
 catch(e){console.error(JSON.stringify({result:'PUBLIC_RESTORE_DIAGNOSTIC_STOPPED',code:safe(e),targetsStarted:false,restoreRepeated:false,tasksRetried:false,rawSQLOrDataOrCredentialsPrinted:false}));process.exitCode=1;}
}
