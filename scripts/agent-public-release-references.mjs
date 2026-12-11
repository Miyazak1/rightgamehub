// Pin the original QQ bootstrap file without reading a replacement path or
// copying configuration into a log. Runtime policy still comes from the DB.
import fs from 'node:fs';import path from 'node:path';
import {fileReceipt} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
export function publicReleaseQQConfigReference(container){
 const command=container?.Config?.Cmd;
 if(!Array.isArray(command)||command[0]!=='node'||command[1]!=='apps/qq-channel/src/cli.mjs'||![3,4].includes(command.length)||command.length===4&&command[3]!=='--run')fail('PUBLIC_RELEASE_QQ_CONFIG_COMMAND_REQUIRED');
 const target=command[2];if(typeof target!=='string'||!path.posix.isAbsolute(target)||target!==path.posix.normalize(target)||/[\0\r\n]/.test(target))fail('PUBLIC_RELEASE_QQ_CONFIG_REFERENCE_REQUIRED');
 const candidates=(container.Mounts??[]).filter(m=>['bind','volume'].includes(m.Type)&&typeof m.Destination==='string'&&(target===m.Destination||target.startsWith(m.Destination.replace(/\/$/,'')+'/'))).sort((a,b)=>b.Destination.length-a.Destination.length);
 if(!candidates.length||candidates[1]?.Destination.length===candidates[0].Destination.length)fail('PUBLIC_RELEASE_QQ_CONFIG_MOUNT_REQUIRED');
 const mount=candidates[0];let file;
 try{
  if(target===mount.Destination)file=fileReceipt(mount.Source);
  else{const base=fs.realpathSync(mount.Source),suffix=target.slice(mount.Destination.replace(/\/$/,'').length+1),actual=fs.realpathSync(path.resolve(base,...suffix.split('/'))),relative=path.relative(base,actual);if(relative===''||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))fail('PUBLIC_RELEASE_QQ_CONFIG_PATH_ESCAPE');file=fileReceipt(actual);}
 }catch(e){if(e.code?.startsWith('PUBLIC_RELEASE_'))throw e;fail('PUBLIC_RELEASE_QQ_CONFIG_FILE_UNAVAILABLE');}
 if(file.bytes>65536||file.bytes<2)fail('PUBLIC_RELEASE_QQ_CONFIG_FILE_INVALID');let value;try{value=JSON.parse(fs.readFileSync(file.realPath));}catch{fail('PUBLIC_RELEASE_QQ_CONFIG_FILE_INVALID');}
 if(!value||Array.isArray(value)||![value.botId,value.groupId].every(v=>typeof v==='string'&&/^[1-9][0-9]{4,15}$/.test(v)&&Number.isSafeInteger(Number(v))))fail('PUBLIC_RELEASE_QQ_CONFIG_IDENTITY_INVALID');
 return {file,target,botId:value.botId,channelId:value.botId+':'+value.groupId};
}
