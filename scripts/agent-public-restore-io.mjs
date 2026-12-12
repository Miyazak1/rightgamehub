// Internal restore I/O. No historical host context, login probe or operator CLI.
import fs from 'node:fs';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
export const fail = code => { throw Error(code); };
export const sha = value => crypto.createHash('sha256').update(value).digest('hex');
export function fileHash(file) {
  const h=crypto.createHash('sha256'), fd=fs.openSync(file,'r'), b=Buffer.alloc(1048576);
  try { let n; while((n=fs.readSync(fd,b,0,b.length,null))) h.update(b.subarray(0,n)); }
  finally { fs.closeSync(fd); } return h.digest('hex');
}
function run(command,args,options={}) {
  const r=spawnSync(command,args,{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024*1024,...options});
  if(r.status!==0||r.error) throw Object.assign(Error('DRILL_COMMAND_FAILED'),{operationFailure:{program:command==='docker'?args[0]:'external',exitCode:r.status,signal:r.signal??null,code:r.error?.code??null,stderrSha256:sha(r.stderr??'')}}); return r.stdout?.trim()??'';
}
export const docker=(args,options)=>run('docker',args,options);
export const inspect=name=>JSON.parse(docker(['inspect',name]))[0];
export const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
export function writeNew(file,value) { fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600}); }
export function sql(db,statement) {
  if(!/^SELECT\b/i.test(statement)||/;|\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|COPY|CALL)\b/i.test(statement)) fail('SELECT_ONLY_REQUIRED');
  return docker(['exec','-e','PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=10000 -c lock_timeout=1000',
    db.container,'psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-U',db.user,'-d',db.database,'-c',statement]);
}
export const sqlJSON=(db,statement)=>JSON.parse(sql(db,statement));
export function dbIdentifier(v) { if(!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(v??'')) fail('DATABASE_IDENTIFIER_INVALID'); return '"'+v+'"'; }
export const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
