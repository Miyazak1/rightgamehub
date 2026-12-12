// Read retained synthetic backup archives only. Emit SQL into a new private
// diagnostic directory; never connect to a database or execute that SQL.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
import {dumpFingerprint} from './agent-database-restore-drill.mjs';
const [recordInput,outInput]=process.argv.slice(2),record=path.resolve(recordInput??'.'),out=path.resolve(outInput??'.');
if(process.argv.length!==4||!/^E:\\CodexData\\build\\Right\\agent-public-application-handover-/.test(record)||!/^E:\\CodexData\\build\\Right\\/.test(out)||fs.existsSync(out))throw Error('EXACT_RETAINED_FIXTURE_AND_FRESH_DIAGNOSTIC_REQUIRED');
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex'),attempt=JSON.parse(fs.readFileSync(path.join(record,'acceptance.json')));if(attempt.failure?.code!=='ACTUAL_APPLICATION_BUSINESS_ROWS_CHANGED'||attempt.existingServicesChanged!==false)throw Error('EXACT_RETAINED_DATA_FAILURE_REQUIRED');
fs.mkdirSync(out,{recursive:true});const records=[];
for(const mode of ['unified','guarded-compat']){
 const dir=path.join(record,'backup-'+mode),receipt=JSON.parse(fs.readFileSync(path.join(dir,'backup.private.json'))),backup=receipt.files.api,file=path.join(dir,'api.dump');
 if(backup.path!==file||backup.realPath!==fs.realpathSync(file)||fs.lstatSync(file).isSymbolicLink()||fs.statSync(file).nlink!==1||sha(file)!==backup.sha256||fs.statSync(file).size!==backup.bytes||backup.sourceImage!=='sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297')throw Error('PINNED_UNMODIFIED_SYNTHETIC_ARCHIVE_REQUIRED');
 const sql=path.join(out,mode+'.private.sql'),input=fs.openSync(file,'r'),output=fs.openSync(sql,'wx',0o600);let result;
 try{result=spawnSync('docker',['run','--rm','-i','--pull','never','--network','none','--read-only','--memory','128m','--user','999:999','--entrypoint','pg_restore',backup.sourceImage,'--file=-'],{stdio:[input,output,'pipe'],windowsHide:true,timeout:120000});}finally{fs.closeSync(input);fs.closeSync(output);}
 if(result.status!==0)throw Error('READONLY_ARCHIVE_SQL_EXTRACTION_FAILED');if(sha(file)!==backup.sha256)throw Error('ARCHIVE_CHANGED_DURING_DIAGNOSTIC');records.push({mode,backupSha256:backup.sha256,sourceId:backup.sourceId,sql,fingerprint:await dumpFingerprint(sql)});
}
if(records[0].sourceId!==records[1].sourceId)throw Error('SAME_FRESH_DATABASE_SOURCE_REQUIRED');
function copies(file){const tables=new Map();let current=null;for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){if(current){if(line==='\\.')current=null;else current.rows.push(line.split('\t'));continue;}const m=line.match(/^COPY public\.([a-z_][a-z0-9_]*) \((.+)\) FROM stdin;$/);if(m){current={columns:m[2].split(', '),rows:[]};tables.set(m[1],current);}}return tables;}
const before=copies(records[0].sql),after=copies(records[1].sql),differences=[];
for(const [table,a]of before){const b=after.get(table);if(!b||JSON.stringify(a.columns)!==JSON.stringify(b.columns))throw Error('SAME_DIAGNOSTIC_TABLE_INVENTORY_REQUIRED');if(JSON.stringify(a.rows.map(JSON.stringify).sort())===JSON.stringify(b.rows.map(JSON.stringify).sort()))continue;
 const id=a.columns.indexOf('id');if(id<0)throw Error('DIAGNOSTIC_CHANGED_TABLE_NEEDS_STABLE_PRIMARY_KEY');const left=new Map(a.rows.map(r=>[r[id],r])),right=new Map(b.rows.map(r=>[r[id],r])),columns=new Set();let inserted=0,removed=0,changed=0;
 for(const [key,row]of left){const other=right.get(key);if(!other){removed++;continue;}if(JSON.stringify(row)!==JSON.stringify(other)){changed++;a.columns.forEach((column,i)=>{if(row[i]!==other[i])columns.add(column);});}}for(const key of right.keys())if(!left.has(key))inserted++;
 differences.push({table,beforeRows:a.rows.length,afterRows:b.rows.length,insertedRows:inserted,removedRows:removed,changedRows:changed,changedColumns:[...columns].sort()});
}
const receipt={result:'PUBLIC_HANDOVER_DATA_ARCHIVES_READONLY_DIAGNOSED',record,backups:records.map(({mode,backupSha256,sourceId})=>({mode,backupSha256,sourceId})),schemaSQLStrictEqual:records[0].fingerprint.schemaSha256===records[1].fingerprint.schemaSha256,sequenceStatesEqual:JSON.stringify(records[0].fingerprint.sequences)===JSON.stringify(records[1].fingerprint.sequences),tableInventoryEqual:before.size===after.size,differences,backupsModified:false,databaseConnected:false,SQLExecuted:false,acceptanceRuleChanged:false,priorFailureRetained:true,onlineTouched:false,oldTasksRetried:false,readyToMerge:false,readyToDeploy:false};fs.writeFileSync(path.join(out,'diagnostic.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(receipt));
