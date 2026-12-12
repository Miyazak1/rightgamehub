// Login archive protection. Requires explicit copy and hash capabilities;
// never extracts into the host or changes a login session.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';
const GATEWAY='mooyu-qq-napcat-1',fail=code=>{throw Error(code);};
export function archiveLoginData(directory,name,{run,hash,quiesced=false}={}){
 if(typeof run!=='function'||typeof hash!=='function')fail('EXPLICIT_LOGIN_ARCHIVE_CAPABILITIES_REQUIRED');
 if(!['login-before-stop.tar','login-stopped.tar'].includes(name))fail('BACKUP_NAME_INVALID');
 const partial=path.join(directory,name+'.partial'),target=path.join(directory,name);if(fs.existsSync(target))fail('NEW_LOGIN_BACKUP_REQUIRED');const fd=fs.openSync(partial,'wx',0o600);
 try{run(['cp','-a',GATEWAY+':/data/.','-'],{encoding:null,timeout:1200000,stdio:['ignore',fd,'pipe']});}finally{fs.closeSync(fd);}
 // Parse all headers and read every regular file to /dev/null; never extract.
 for(const args of [['-tf',partial],['-xOf',partial]]){const r=spawnSync('tar',args,{stdio:['ignore','ignore','pipe'],timeout:1200000});if(r.error||r.status!==0)fail('LOGIN_ARCHIVE_VALIDATION_FAILED');}
 const bytes=fs.statSync(partial).size;if(bytes<1024)fail('LOGIN_ARCHIVE_EMPTY');fs.renameSync(partial,target);
 return{file:name,bytes,sha256:hash(target),quiesced,archiveFullyRead:true,ownerMetadataRetained:true};
}
