// Inspect already generated private evidence only. No restore or acceptance override.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import readline from 'node:readline';
import {normalizeNamedTableChecks,checkNormalizationDefinitions,CHECK_NORMALIZATION_VERSION} from './agent-restore-check-normalization.mjs';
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
export async function normalizedCheckEvidence(file) {
 let inCopy=false,sql='',bytes=0;
 for await(const line of readline.createInterface({input:fs.createReadStream(file),crlfDelay:Infinity})) {
  bytes+=Buffer.byteLength(line)+1;if(bytes>2*1024**3)throw Error('DIAGNOSTIC_FILE_LIMIT_EXCEEDED');
  if(inCopy){if(line==='\\.')inCopy=false;continue;}
  if(/^COPY .+ FROM stdin;$/.test(line)){inCopy=true;continue;}
  if(/^SELECT pg_catalog\.setval\(/.test(line)||/^-- (?:Started on |Completed on )/.test(line)||/^\\(?:un)?restrict [A-Za-z0-9]+$/.test(line))continue;
  sql+=line+'\n';if(sql.length>32*1024*1024)throw Error('SCHEMA_NORMALIZATION_LIMIT');
 }
 if(inCopy)throw Error('TRUNCATED_COPY_DATA');const normalized=normalizeNamedTableChecks(sql);
 return {rawSchemaSha256:hash(sql),normalizedSchemaSha256:hash(normalized.normalizedSQL),checks:normalized.checks};
}
export function compareCheckEvidence(a,b) {
 const x=new Map(a.checks.map(c=>[c.key,c])),y=new Map(b.checks.map(c=>[c.key,c]));
 if(x.size!==a.checks.length||y.size!==b.checks.length)throw Error('CHECK_LABEL_COLLISION');
 const changed=[];for(const key of new Set([...x.keys(),...y.keys()])) {
  const p=x.get(key),q=y.get(key);
  if(!p||!q||p.rawSha256!==q.rawSha256)changed.push({checkLabelSha256:hash(key),bothPresent:!!p&&!!q,canonicalEqual:!!p&&!!q&&p.canonicalSha256===q.canonicalSha256});
 }
 return {normalizationVersion:CHECK_NORMALIZATION_VERSION,normalizedSchemaEqual:a.normalizedSchemaSha256===b.normalizedSchemaSha256,
  originalCheckCount:a.checks.length,restoredCheckCount:b.checks.length,differentRawChecks:changed.length,
  everyChangedCheckCanonicalEqual:changed.every(c=>c.canonicalEqual),changedChecks:changed.slice(0,20),acceptanceRuleChanged:false};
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