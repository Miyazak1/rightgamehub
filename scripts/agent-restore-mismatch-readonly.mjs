// Inspect already generated private evidence only. No restore or acceptance override.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import readline from 'node:readline';import {pathToFileURL} from 'node:url';
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const knownType=v=>new Set(['DATABASE','DATABASE PROPERTIES','SCHEMA','EXTENSION','COMMENT','TYPE','FUNCTION','PROCEDURE','TABLE','TABLE DATA','SEQUENCE','SEQUENCE OWNED BY','SEQUENCE SET','VIEW','MATERIALIZED VIEW','MATERIALIZED VIEW DATA','INDEX','CONSTRAINT','FK CONSTRAINT','TRIGGER','RULE','ACL','DEFAULT ACL','POLICY','ROW SECURITY','BLOB','BLOBS','BLOB COMMENTS','PUBLICATION','PUBLICATION TABLE','EVENT TRIGGER','FOREIGN TABLE','SERVER','USER MAPPING','SECURITY LABEL']).has(v)?v:'OTHER';
export function compareStoredFingerprints(a,b) {
 const left=new Map(a.tables.map(t=>[t.copy,t])),right=new Map(b.tables.map(t=>[t.copy,t]));
 if(left.size!==a.tables.length||right.size!==b.tables.length)throw Error('DUPLICATE_TABLE_FINGERPRINT');
 const different=[];
 for(const key of new Set([...left.keys(),...right.keys()])) {
  const x=left.get(key),y=right.get(key);
  if(!same(x,y))different.push({tableLabelSha256:hash(key),originalPresent:!!x,restoredPresent:!!y,originalRows:x?.rows??null,restoredRows:y?.rows??null,rowsAndDigestEqual:!!x&&!!y&&x.rows===y.rows&&x.sha256===y.sha256});
 }
 return {originalTables:a.tables.length,restoredTables:b.tables.length,originalRows:a.rows,restoredRows:b.rows,
  tableDataEqual:different.length===0,differentTables:different.slice(0,20),differentTablesCount:different.length,
  sequencesEqual:same(a.sequences,b.sequences),originalSequences:a.sequences.length,restoredSequences:b.sequences.length,
  strictSchemaEqual:a.schemaSha256===b.schemaSha256};
}
export async function schemaBlocks(file) {
 let inCopy=false,block=null,preamble=crypto.createHash('sha256'),digest=null,bytes=0;const blocks=[];
 const flush=()=>{if(block)blocks.push({...block,bodySha256:digest.digest('hex')});};
 for await(const line of readline.createInterface({input:fs.createReadStream(file),crlfDelay:Infinity})) {
  bytes+=Buffer.byteLength(line)+1;if(bytes>2*1024**3)throw Error('DIAGNOSTIC_FILE_LIMIT_EXCEEDED');
  if(inCopy){if(line==='\\.')inCopy=false;continue;}
  if(/^COPY .+ FROM stdin;$/.test(line)){inCopy=true;continue;}
  if(/^SELECT pg_catalog\.setval\(/.test(line)||/^-- (?:Started on |Completed on )/.test(line)||/^\\(?:un)?restrict [A-Za-z0-9]+$/.test(line))continue;
  const header=line.match(/^-- Name: (.*); Type: ([A-Z ]+); Schema: (.*); Owner: (.*)$/);
  if(header){flush();block={labelSha256:hash(line),type:knownType(header[2])};digest=crypto.createHash('sha256');}
  (digest??preamble).update(line+'\n');
 }
 if(inCopy)throw Error('TRUNCATED_COPY_DATA');flush();
 return {preambleSha256:preamble.digest('hex'),blocks};
}
export function compareSchemaBlocks(a,b) {
 const bag=v=>v.blocks.map(x=>x.labelSha256+':'+x.bodySha256).sort();
 const left=new Map(a.blocks.map(x=>[x.labelSha256,x])),right=new Map(b.blocks.map(x=>[x.labelSha256,x]));
 const difference=[];
 for(const key of new Set([...left.keys(),...right.keys()])) {
  const x=left.get(key),y=right.get(key);
  if(!same(x,y))difference.push({labelSha256:key,type:x?.type??y?.type,originalPresent:!!x,restoredPresent:!!y,bodyEqual:!!x&&!!y&&x.bodySha256===y.bodySha256});
 }
 return {preambleEqual:a.preambleSha256===b.preambleSha256,originalBlocks:a.blocks.length,restoredBlocks:b.blocks.length,
  exactBlockMultisetEqual:same(bag(a),bag(b)),orderedBlockDigestsEqual:same(a.blocks,b.blocks),
  uniqueLabels:left.size===a.blocks.length&&right.size===b.blocks.length,differentBlocksCount:difference.length,differentBlocks:difference.slice(0,20),
  heuristicOnly:true,acceptanceRuleChanged:false};
}
export async function inspectRestoreEvidence(record,{readJSON=f=>JSON.parse(fs.readFileSync(f)),validateFile=()=>{}}={}) {
 const stoppedFile=path.join(record,'stopped.json');validateFile(stoppedFile);const stopped=readJSON(stoppedFile);
 if(stopped.result!=='DATABASE_RESTORE_DRILL_STOPPED'||stopped.code!=='FULL_RESTORE_CONTENT_MISMATCH')throw Error('EXACT_MISMATCH_RECORD_REQUIRED');
 const results=[];
 for(const database of ['api','qq']) {
  const p=path.join(record,database+'-comparison.private.json');if(!fs.existsSync(p))continue;validateFile(p);
  const c=readJSON(p),original=path.join(record,database+'-original.private.sql'),restored=path.join(record,database+'-restored.private.sql');validateFile(original);validateFile(restored);
  const a=await schemaBlocks(original),b=await schemaBlocks(restored);
  results.push({database,storedMatched:c.matched,content:compareStoredFingerprints(c.original,c.restored),schemaBlocks:compareSchemaBlocks(a,b)});
 }
 if(!results.length)throw Error('COMPARISON_EVIDENCE_MISSING');
 return {result:'DATABASE_RESTORE_MISMATCH_READONLY_DIAGNOSED',completedDatabases:stopped.completedDatabases,comparisons:results,
  restoreAccepted:false,acceptanceRuleChanged:false,backupModified:false,sourceDatabaseModified:false,targetsStarted:false,servicesRestarted:false,
  restoreRepeated:false,tasksRetried:false,rawSQLOrDataOrCredentialsPrinted:false};
}
export function mismatchDiagnosticShell() {
 return `#!/usr/bin/env bash
set -euo pipefail
umask 077
bundle=/www/backup/gamehub/agent-recovery-drills-20261203-r3
cd "$bundle"
sha256sum --check SHA256SUMS
shopt -s nullglob
reports=(/www/backup/gamehub/agent-unified-review-20261202-*/preparation-report.json)
failures=(/www/backup/gamehub/agent-database-restore-drill-20261203-*/stopped.json)
if (( \${#reports[@]} != 1 || \${#failures[@]} != 1 )); then echo UNIQUE_REVIEW_AND_FAILED_RESTORE_REQUIRED; exit 2; fi
report=\${reports[0]}
record=$(dirname -- "\${failures[0]}")
runtime=$(awk -F '"' '$2=="nodeRuntime" {print $4; exit}' "$report")
node_hash=$(awk -F '"' '$2=="nodeSha256" {print $4; exit}' "$report")
[[ "$node_hash" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\\n' "$node_hash" "$runtime" | sha256sum --check --status -
nice -n 10 "$runtime" --input-type=module - "$report" "$bundle" "$record" <<'RESTORE_MISMATCH_READONLY'
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import readline from 'node:readline';import{pathToFileURL}from'node:url';
const hash=${hash.toString()};const same=${same.toString()};const knownType=${knownType.toString()};
${compareStoredFingerprints.toString()}
${schemaBlocks.toString()}
${compareSchemaBlocks.toString()}
${inspectRestoreEvidence.toString()}
try {
 const {context,privateFile,identity,inspect,json}=await import(pathToFileURL(path.join(process.argv[3],'scripts/agent-recovery-drill-common.mjs')).href);
 const ctx=await context(process.argv[2]),record=process.argv[4];
 if(!/^\\/www\\/backup\\/gamehub\\/agent-database-restore-drill-20261203-[A-Za-z0-9]{6}$/.test(record))throw Error('RECORD_PATH_INVALID');
 const result=await inspectRestoreEvidence(record,{validateFile:privateFile});
 const plan=json(privateFile(path.join(record,'plan.private.json')));
 result.productionContainerIdentitiesUnchangedSinceRestoreStart=plan.sourceContainers.every(c=>identity(inspect(c.name))===c.hash);
 ctx.assertPreserved();console.log(JSON.stringify(result));
}catch {console.log(JSON.stringify({result:'DATABASE_RESTORE_MISMATCH_DIAGNOSTIC_READ_FAILED',targetsStarted:false,restoreRepeated:false,tasksRetried:false,rawSQLOrDataOrCredentialsPrinted:false}));process.exitCode=1;}
RESTORE_MISMATCH_READONLY
`;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const out=path.resolve(process.argv[2]??'');if(!/^E:\\CodexData\\(?:temp|build\\Right)\\/i.test(out))throw Error('E_OUTPUT_REQUIRED');
 fs.writeFileSync(out,mismatchDiagnosticShell().replace(/\r\n/g,'\n'),{flag:'wx'});console.log(out);
}
