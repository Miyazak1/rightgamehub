import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';

export const CLOSED_DOMAIN_KEYS=Object.freeze([
  'PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED',
  'PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED',
]);
const fail=code=>{throw Object.assign(new Error(code),{code});};
export function canonical(value){
  if(value===null||typeof value==='boolean'||typeof value==='string')return JSON.stringify(value);
  if(typeof value==='number'&&Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype){
    return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
  }
  fail('PUBLIC_RELEASE_CANONICAL_VALUE_INVALID');
}
export const digest=value=>crypto.createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:canonical(value)).digest('hex');
// `docker compose config --format json` serializes literal dollars as pairs,
// including values injected through environment references. Inspect Env/Cmd is
// already effective data and must never be decoded with this function.
export function decodeComposeConfig(value){
  if(typeof value==='string')return value.replaceAll('$$',()=> '$');
  if(Array.isArray(value))return value.map(decodeComposeConfig);
  if(value&&Object.getPrototypeOf(value)===Object.prototype)return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,decodeComposeConfig(item)]));
  if(value===null||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return value;
  fail('PUBLIC_RELEASE_COMPOSE_CONFIG_INVALID');
}
export function environment(container){
  const out=Object.create(null);
  for(const item of container?.Config?.Env??[]){
    if(typeof item!=='string'||item.includes('\0'))fail('PUBLIC_RELEASE_ENVIRONMENT_INVALID');
    const index=item.indexOf('='),key=item.slice(0,index);
    if(index<1||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)||Object.hasOwn(out,key))fail('PUBLIC_RELEASE_ENVIRONMENT_INVALID');
    out[key]=item.slice(index+1);
  }
  return out;
}
export function assertClosedDomains(container){
  const values=environment(container);
  if(CLOSED_DOMAIN_KEYS.some(key=>values[key]!==undefined&&values[key]!=='false'))fail('PUBLIC_RELEASE_CLOSED_DOMAIN_REQUIRED');
}
const pairs=object=>Object.entries(object??{}).sort(([a],[b])=>a.localeCompare(b));
export function containerFingerprint(c){
  if(!c?.Config||!c.HostConfig||!Array.isArray(c.Mounts)||!c.NetworkSettings?.Networks)fail('PUBLIC_RELEASE_CONTAINER_METADATA_REQUIRED');
  // An unrelated Docker container may legally contain duplicate Env entries.
  // Fingerprint that ordered array without interpreting it. Every configured
  // release target still goes through strict environment() before use.
  let values;
  try { values=pairs(environment(c)); }
  catch(error) {
    const raw=c.Config.Env;
    if(error.code!=='PUBLIC_RELEASE_ENVIRONMENT_INVALID'||!Array.isArray(raw)||
      raw.some(item=>typeof item!=='string'||item.includes('\0')||!/^[A-Za-z_][A-Za-z0-9_]*=/.test(item))||
      new Set(raw.map(item=>item.slice(0,item.indexOf('=')))).size===raw.length)throw error;
    values={orderedDuplicateEnvironment:raw};
  }
  return digest({
    image:c.Image,environment:values,entrypoint:c.Config.Entrypoint??null,command:c.Config.Cmd??null,
    user:c.Config.User??'',workingDirectory:c.Config.WorkingDir??'',labels:pairs(c.Config.Labels),
    mounts:[...c.Mounts].sort((a,b)=>canonical(a).localeCompare(canonical(b))),
    networks:pairs(c.NetworkSettings.Networks).map(([name,n])=>({name,aliases:[...n.Aliases??[]].sort(),
      networkId:n.NetworkID??null,ipv4:n.IPAMConfig?.IPv4Address??null,ipv6:n.IPAMConfig?.IPv6Address??null})),
    hostConfig:c.HostConfig,
  });
}
export function containerReceipt(c){
  const id=c?.Id,name=c?.Name?.replace(/^\//,'');
  if(!/^[a-f0-9]{64}$/.test(id??'')||!name||!/^sha256:[a-f0-9]{64}$/.test(c.Image??''))fail('PUBLIC_RELEASE_IMMUTABLE_IDENTITY_REQUIRED');
  return {name,id,image:c.Image,fingerprint:containerFingerprint(c),running:c.State?.Running===true,
    paused:c.State?.Paused===true,startedAt:c.State?.StartedAt??null,restarts:c.RestartCount??0,
    health:c.State?.Health?.Status??null};
}
const absolute=value=>typeof value==='string'&&value.length>0&&!/[\0\r\n]/.test(value)&&(path.posix.isAbsolute(value)||path.win32.isAbsolute(value));
export function composeReference(container){
  const l=container?.Config?.Labels??{},directory=l['com.docker.compose.project.working_dir'],project=l['com.docker.compose.project'],service=l['com.docker.compose.service'];
  const files=l['com.docker.compose.project.config_files']?.split(','),envFiles=(l['com.docker.compose.project.environment_file']??'').split(',').filter(Boolean);
  if(!absolute(directory)||!project||!service||!Array.isArray(files)||!files.length||[...files,...envFiles].some(f=>!absolute(f))||
    !/^[a-z0-9][a-z0-9_-]*$/.test(project)||!/^[-A-Za-z0-9_.]+$/.test(service))fail('PUBLIC_RELEASE_ORIGINAL_COMPOSE_REQUIRED');
  return {directory,project,service,files,envFiles,args:['compose','--project-directory',directory,
    ...envFiles.flatMap(f=>['--env-file',f]),'-p',project,...files.flatMap(f=>['-f',f])]};
}
export function fileReceipt(filename){
  const resolved=path.resolve(filename),real=fs.realpathSync(resolved),stat=fs.statSync(real);
  if(!stat.isFile())fail('PUBLIC_RELEASE_REGULAR_INPUT_REQUIRED');
  const fd=fs.openSync(real,'r'),hash=crypto.createHash('sha256'),buffer=Buffer.alloc(1024*1024);
  try{let n;while((n=fs.readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,n));}finally{fs.closeSync(fd);}
  return {path:resolved,realPath:real,bytes:stat.size,sha256:hash.digest('hex')};
}
export function verifyFileReceipt(receipt){
  if(canonical(fileReceipt(receipt.path))!==canonical(receipt))fail('PUBLIC_RELEASE_SOURCE_FILE_CHANGED');
}
export function createPrivateRecord(directory,value){
  const resolved=path.resolve(directory);
  if(fs.existsSync(resolved)||!fs.statSync(path.dirname(resolved)).isDirectory())fail('PUBLIC_RELEASE_NEW_PRIVATE_RECORD_REQUIRED');
  fs.mkdirSync(resolved,{mode:0o700});
  try{fs.writeFileSync(path.join(resolved,'state.private.json'),JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});}
  catch(error){throw Object.assign(Error('PUBLIC_RELEASE_PRIVATE_RECORD_INCOMPLETE'),{cause:error});}
  return resolved;
}
// Preparation receives this restricted adapter. It cannot create/import images,
// exec a process, stop a service, or perform database reads with arbitrary SQL.
export function assertMetadataDockerArgs(args){
  if(!Array.isArray(args)||args.some(x=>typeof x!=='string'||/[\0\r\n]/.test(x)))fail('PUBLIC_RELEASE_DOCKER_ARGUMENTS_INVALID');
  if(args[0]==='inspect'&&args.length>1&&args.slice(1).every(x=>!x.startsWith('-')))return;
  if(args[0]==='image'&&args[1]==='inspect'&&args.length>2&&args.slice(2).every(x=>!x.startsWith('-')))return;
  if(args[0]==='ps'&&args.slice(1).every((x,i,a)=>['-aq','-q','--all','--quiet'].includes(x)||x==='--filter'&&a[i+1]?.startsWith('label=')||i>0&&a[i-1]==='--filter'&&x.startsWith('label=')))return;
  if(args[0]==='compose'){
    const command=args.indexOf('config');
    if(command>0&&canonical(args.slice(command))===canonical(['config','--format','json'])){
      const prefix=args.slice(1,command),takesValue=new Set(['--project-directory','--env-file','-p','--project-name','-f','--file','--profile']);
      let valid=true;for(let i=0;i<prefix.length;i++){if(!takesValue.has(prefix[i])||i+1>=prefix.length||prefix[i+1].startsWith('-')){valid=false;break;}i++;}
      if(valid)return;
    }
  }
  fail('PUBLIC_RELEASE_METADATA_MUTATION_REFUSED');
}
export function metadataDocker(args,{cwd,env,timeout=30000}={}){
  assertMetadataDockerArgs(args);
  const result=spawnSync('docker',args,{cwd,env,encoding:'utf8',windowsHide:true,timeout,maxBuffer:16*1024**2});
  // Docker output can contain raw container environments. Keep both streams out
  // of errors and public receipts; callers parse the result in memory only.
  if(result.status!==0)fail('PUBLIC_RELEASE_METADATA_READ_FAILED');
  return result.stdout;
}
