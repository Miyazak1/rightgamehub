// Fixed cold probes only: no original mounts, credentials, networks, commands
// or application entrypoints are inherited by the temporary process.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {randomBytes} from 'node:crypto';
import {canonical,digest,containerReceipt} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const imageId=v=>/^sha256:[a-f0-9]{64}$/.test(v??''),id=v=>/^[a-f0-9]{64}$/.test(v??'');
const roots=['apps/api/src','apps/api/common-schema','apps/api/migrations','shared','scripts/agent-restore-check-normalization.mjs'];
export function publicReleaseSourceInventory(root){
 const result={};
 function walk(relative){const filename=path.join(root,...relative.split('/')),s=fs.lstatSync(filename);if(s.isSymbolicLink())fail('PUBLIC_RELEASE_SOURCE_SYMLINK_REFUSED');if(s.isDirectory()){for(const name of fs.readdirSync(filename).sort())walk(relative+'/'+name);}else{if(!s.isFile()||s.size>16*1024**2||Object.keys(result).length>=2048)fail('PUBLIC_RELEASE_SOURCE_INVENTORY_LIMIT');result[relative]=digest(fs.readFileSync(filename,'utf8').replace(/\r\n?/g,'\n'));}}
 for(const relative of roots)walk(relative);return result;
}
// This text is fixed in the reviewed tool. It reads files, never imports them.
const imageSourceScript="const fs=require('fs'),crypto=require('crypto'),out={};function walk(p){const s=fs.lstatSync('/app/'+p);if(s.isSymbolicLink())throw Error('SYMLINK');if(s.isDirectory()){for(const n of fs.readdirSync('/app/'+p).sort())walk(p+'/'+n);}else{if(!s.isFile()||s.size>16777216||Object.keys(out).length>=2048)throw Error('LIMIT');out[p]=crypto.createHash('sha256').update(fs.readFileSync('/app/'+p,'utf8').replace(/\\r\\n?/g,'\\n')).digest('hex');}}for(const p of "+JSON.stringify(roots)+")walk(p);console.log(JSON.stringify(out));";
export function releaseProbeDocker(args,{cwd,env}={}){
 const r=spawnSync('docker',args,{cwd,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024**2});
 if(r.status!==0||r.error||r.signal)fail('PUBLIC_RELEASE_COLD_PROBE_UNCERTAIN');return r.stdout.trim();
}
export function createPublicReleaseProbes({run=releaseProbeDocker}={}){
 const owner=randomBytes(16).toString('hex'),label='codex.public-release.cold-probe',identities=new Map();
 function execute(image,entrypoint,command,{user='0',groups=[]}={}){
  if(!imageId(image)||typeof user!=='string'||/[\0\r\n]/.test(user)||user.length>256||!Array.isArray(groups)||groups.length>64||groups.some(v=>typeof v!=='string'||!/^[-A-Za-z0-9_.]+$/.test(v)))fail('PUBLIC_RELEASE_COLD_PROBE_SCOPE_REQUIRED');
  let created;
  try{
   created=run(['create','--pull','never','--label',label+'='+owner,'--network','none','--read-only','--restart','no','--memory','96m','--cpus','0.5','--pids-limit','32','--cap-drop','ALL','--security-opt','no-new-privileges:true','--user',user||'0',...groups.flatMap(v=>['--group-add',v]),'--entrypoint',entrypoint,image,...command]).trim();
   if(!id(created))fail('PUBLIC_RELEASE_COLD_PROBE_ID_REQUIRED');
   const output=run(['start','--attach',created]),rows=JSON.parse(run(['inspect',created])),c=rows[0];
   if(rows.length!==1||c.Id!==created||c.Image!==image||c.Config?.Labels?.[label]!==owner||c.State?.Running||c.State?.ExitCode!==0||c.State?.OOMKilled||c.RestartCount!==0||c.Mounts?.length||c.HostConfig?.NetworkMode!=='none')fail('PUBLIC_RELEASE_COLD_PROBE_RECEIPT_INVALID');
   return {output,receipt:{image,containerId:created,user:user||'0',groups:[...groups],network:'none',mounts:0,exitCode:0,applicationStarted:false}};
  }finally{
   // Never select by a broad label/name. An uncertain create reply is retained
   // for review; a known ID must match both image and unpredictable owner.
   if(id(created)){const rows=JSON.parse(run(['inspect',created]));if(rows.length!==1||rows[0].Id!==created||rows[0].Image!==image||rows[0].Config?.Labels?.[label]!==owner)fail('PUBLIC_RELEASE_COLD_PROBE_CLEANUP_SCOPE_CHANGED');run(['rm','-f',created]);}
  }
 }
 return Object.freeze({
  identity(image,user='',groups=[]){const key=canonical([image,user,groups]);if(!identities.has(key)){const p=execute(image,'/bin/sh',['-c','set -eu; id -u; id -g; id -G'],{user,groups}),lines=p.output.split(/\r?\n/);if(lines.length!==3||!lines.every(v=>/^\d+(?: \d+)*$/.test(v))||lines.slice(0,2).some(v=>v.includes(' ')))fail('PUBLIC_RELEASE_COLD_IDENTITY_INVALID');const [uid,gid]=lines.slice(0,2).map(Number),ids=[...new Set(lines[2].split(' ').map(Number))].sort((a,b)=>a-b);if([uid,gid,...ids].some(v=>!Number.isSafeInteger(v)||v<0)||!ids.includes(gid))fail('PUBLIC_RELEASE_COLD_IDENTITY_INVALID');identities.set(key,{uid,gid,groups:ids,probe:p.receipt});}return structuredClone(identities.get(key));},
  applicationSources(image,root){const expected=publicReleaseSourceInventory(root),p=execute(image,'node',['-e',imageSourceScript]);let actual;try{actual=JSON.parse(p.output);}catch{fail('PUBLIC_RELEASE_IMAGE_SOURCE_INVENTORY_INVALID');}if(canonical(actual)!==canonical(expected))fail('PUBLIC_RELEASE_TARGET_SOURCE_MISMATCH');return {inventorySha256:digest(expected),files:Object.keys(expected).length,lineEndings:'normalized-lf',probe:p.receipt};},
 });
}
export function inspectPublicReleaseInventory(run){
 const ids=run(['ps','-aq','--no-trunc']).trim().split(/\s+/).filter(Boolean);if(!ids.length||ids.some(v=>!id(v)))fail('PUBLIC_RELEASE_SOURCE_INVENTORY_REQUIRED');const containers=JSON.parse(run(['inspect',...ids]));if(!Array.isArray(containers)||containers.length!==ids.length||new Set(containers.map(c=>c.Id)).size!==ids.length)fail('PUBLIC_RELEASE_SOURCE_INVENTORY_INVALID');return containers;
}
export function assertPublicReleaseInventory(review,containers){
 const stable=r=>{const {health,...v}=r;return v;},sort=rows=>rows.map(stable).sort((a,b)=>a.id.localeCompare(b.id));
 if(review?.schemaVersion!=='agent-public-release-review-v1'||review.executionLocked!==true||!Array.isArray(review.roles)||review.roles.length!==4||review.roles.map(r=>r.role).sort().join(',')!=='api,executor,qq,web'||!Array.isArray(review.protectedContainers)||canonical(sort([...review.roles.map(r=>r.original),...review.protectedContainers]))!==canonical(sort(containers.map(containerReceipt))))fail('PUBLIC_RELEASE_REVIEW_INVENTORY_CHANGED');
 return true;
}
