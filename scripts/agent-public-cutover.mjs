// Historical 163/166 cutover compatibility controller, projected into public layers.
// This is an explicitly invoked host boundary; shared diagnostic readers stay readonly.
import {pathToFileURL,fileURLToPath} from 'node:url';
import {off,fail,hash,fileHash,read,write,env,uuid,image,identifier,database,fs,path,crypto,spawnSync,composeArgs,fingerprint,SCHEDULE_INVARIANT_SQL,PAPER_KEYS,OUTBOX_WINDOW_SQL,WINDOW_QUERIES,EXECUTION_SERVICE_RE,assessOutboxWindow,legacyQQParticipantStatements,decodeComposeConfig} from './agent-public-cutover-context.mjs';
import {cutoverContextOperations} from './agent-public-cutover-context-operations.mjs';
import {cutoverPreparationOperations} from './agent-public-cutover-preparation-operations.mjs';
import {cutoverBackupOperations} from './agent-public-cutover-backup-operations.mjs';
import {cutoverLifecycleOperations} from './agent-public-cutover-lifecycle-operations.mjs';
import {cutoverToolBundle,CUTOVER_SOURCE_FILE,CUTOVER_LAUNCHER_FILE} from './agent-public-cutover-bundle.mjs';
export {composeArgs,fingerprint,SCHEDULE_INVARIANT_SQL,PAPER_KEYS,WINDOW_QUERIES,OUTBOX_WINDOW_SQL,assessOutboxWindow,legacyQQParticipantStatements};
export class Cutover extends cutoverLifecycleOperations(cutoverBackupOperations(cutoverPreparationOperations(cutoverContextOperations(class {})))) {
 constructor(record,{run,now=()=>Date.now()}={}){super();this.record=path.resolve(record);this.now=now;this.run=run??((args,options={})=>{const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:16000000,...options});if(r.status!==0)fail('DOCKER_OPERATION_FAILED');return r.stdout?.trim()??'';});}
 persistTools(){
  if(!this.state||this.state.phase!=='prepared'||!Array.isArray(this.state.files)||fs.realpathSync(this.record)!==this.record)fail('PREPARED_PRIVATE_RECORD_REQUIRED');
  const rows=cutoverToolBundle({read:p=>fs.readFileSync(p===CUTOVER_SOURCE_FILE?fileURLToPath(import.meta.url):new URL('../'+p,import.meta.url))});
  for(const row of rows){const file=path.join(this.record,row.path);fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});fs.writeFileSync(file,row.bytes,{flag:'wx',mode:0o600});this.state.files.push({path:file,sha256:fileHash(file)});}
  return path.join(this.record,CUTOVER_LAUNCHER_FILE);
 }
}
export async function main(argv=process.argv.slice(2)){
 if(process.platform!=='win32'&&argv[0]!=='--lock-held'&&['backup','upgrade','rollback','close-paper','complete-migration','abort-before-migration'].includes(argv[0])){const r=spawnSync('flock',['-n','/var/lock/mooyu-agent-plugin-release.lock',process.execPath,process.argv[1],'--lock-held',...argv],{encoding:'utf8',maxBuffer:4000000,timeout:3600000});if(r.status!==0)fail(/^[A-Z0-9_]+$/.test(r.stderr?.trim()??'')?r.stderr.trim():'CUTOVER_LOCK_OR_OPERATION_FAILED');return JSON.parse(r.stdout.trim());}
 if(argv[0]==='--lock-held')argv=argv.slice(1);
 const [command,...args]=argv;
 if(command==='prepare'){const [specFile,manifestFile,record]=args;if(!record)fail('PREPARE_ARGUMENTS_REQUIRED');return new Cutover(record).prepare(read(specFile),read(manifestFile));}
 const [record]=args;if(!record)fail('PRIVATE_RECORD_REQUIRED');const tool=new Cutover(record);tool.load();
 if(command==='check')return tool.checkWindow({allowPaper:args.includes('--allow-existing-paper')});
 if(!['backup','upgrade','rollback','close-paper','complete-migration','abort-before-migration'].includes(command))fail('UNKNOWN_COMMAND');
 const lock=process.platform==='win32'?path.join(path.parse(tool.record).root,'CodexData','temp','mooyu-agent-cutover.lock'):'/var/lock/mooyu-agent-plugin-cutover.lock';try{fs.mkdirSync(lock,{mode:0o700});}catch{fail('RELEASE_WINDOW_LOCKED');}
 try{if(command==='backup')return tool.backup();if(command==='upgrade')return tool.upgrade();if(command==='rollback')return tool.rollback();if(command==='close-paper')return tool.paperClose();if(command==='complete-migration')return tool.completeMigration();if(command==='abort-before-migration')return tool.abortBeforeMigration();}finally{fs.rmdirSync(lock);}
 fail('UNKNOWN_COMMAND');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(/^[A-Z0-9_]+$/.test(e.message)?e.message:'CUTOVER_FAILED');process.exitCode=1;});
