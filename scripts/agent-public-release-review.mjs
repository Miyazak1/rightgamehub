// Metadata preparation only. This module has no service, database, migration,
// image-import, login or retry command. Review records remain execution locked.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {canonical,digest,environment,containerReceipt,composeReference,assertClosedDomains,
  fileReceipt,verifyFileReceipt,createPrivateRecord,metadataDocker,assertMetadataDockerArgs,decodeComposeConfig} from './agent-public-release-common.mjs';
import {publicReplacementEnvironment} from './agent-public-replacement-profile.mjs';

const fail=code=>{throw Object.assign(new Error(code),{code});};
const expectedRoles=['api','executor','qq','web'];
const imageId=value=>/^sha256:[a-f0-9]{64}$/.test(value??'');
const downloadBindings=[['AGENT_DOWNLOADS_DIR','/srv/agent-downloads'],['DESKTOP_DOWNLOADS_DIR','/srv/desktop-downloads']];
export function reviewComposeEnvironment(web,api,inherited=process.env){
  const values={...Object.fromEntries(Object.entries(inherited).filter(([key])=>!key.startsWith('MOOYU_CUTOVER_API_')))};
  for(const [key,destination]of downloadBindings){
    const matches=web.Mounts.filter(m=>m.Destination===destination);
    if(matches.length!==1||matches[0].Type!=='bind'||matches[0].RW!==false||!fs.statSync(matches[0].Source).isDirectory())fail('PUBLIC_RELEASE_DOWNLOAD_BINDING_REQUIRED');
    values[key]=matches[0].Source;
  }
  for(const [key,value]of Object.entries(environment(api)))values['MOOYU_CUTOVER_API_'+key]=value;
  return values;
}
const codeRoots=['/app/apps','/app/packages','/app/node_modules','/app/shared','/app/scripts','/srv/gamehub'];
export function assertNoCodeMaskingMounts(container){
  for(const mount of container.Mounts){
    if(typeof mount.Destination!=='string'||!mount.Destination.startsWith('/'))fail('PUBLIC_RELEASE_MOUNT_METADATA_INVALID');
    const destination=path.posix.normalize(mount.Destination);
    if(codeRoots.some(root=>root===destination||root.startsWith(destination.replace(/\/$/,'')+'/')||destination.startsWith(root+'/')))fail('PUBLIC_RELEASE_CODE_MASKING_MOUNT');
  }
}
function effectiveEnvironment(image,service){
  const out={...environment(image)};
  for(const [key,value]of Object.entries(service.environment??{})){
    if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)||!['string','number','boolean'].includes(typeof value))fail('PUBLIC_RELEASE_RENDERED_ENVIRONMENT_INVALID');
    out[key]=String(value);
  }
  return out;
}
function validateService(container,reference,model,baseImage){
  const service=model.services?.[reference.service];
  if(!service||baseImage.Id!==container.Image)fail('PUBLIC_RELEASE_COMPOSE_IMAGE_DRIFT');
  if(canonical(Object.entries(effectiveEnvironment(baseImage,service)).sort())!==canonical(Object.entries(environment(container)).sort()))fail('PUBLIC_RELEASE_COMPOSE_ENVIRONMENT_DRIFT');
  const normalize=value=>Array.isArray(value)&&value.length===0?null:value??null;
  for(const [key,property]of [['command','Cmd'],['entrypoint','Entrypoint']]){
    const wanted=normalize(service[key]??baseImage.Config[property]);
    if(wanted!==null&&!Array.isArray(wanted))fail('PUBLIC_RELEASE_RENDERED_COMMAND_REVIEW_REQUIRED');
    if(canonical(wanted)!==canonical(normalize(container.Config[property])))fail('PUBLIC_RELEASE_COMPOSE_COMMAND_DRIFT');
  }
  if(String(service.user??baseImage.Config.User??'')!==String(container.Config.User??''))fail('PUBLIC_RELEASE_COMPOSE_USER_DRIFT');
  if((service.volumes??[]).length!==container.Mounts.length)fail('PUBLIC_RELEASE_COMPOSE_MOUNT_DRIFT');
  for(const mount of container.Mounts){
    const matches=(service.volumes??[]).filter(v=>v.target===mount.Destination);
    if(matches.length!==1)fail('PUBLIC_RELEASE_COMPOSE_MOUNT_DRIFT');
    const v=matches[0],source=v.type==='volume'?(model.volumes?.[v.source]?.name??v.source):v.source;
    if(v.type!==mount.Type||source!==(mount.Type==='volume'?mount.Name:mount.Source)||Boolean(v.read_only)===mount.RW)fail('PUBLIC_RELEASE_COMPOSE_MOUNT_DRIFT');
  }
  const networkNames=Object.keys(service.networks??{default:null}).map(n=>model.networks?.[n]?.name??n).sort();
  if(canonical(networkNames)!==canonical(Object.keys(container.NetworkSettings.Networks).sort()))fail('PUBLIC_RELEASE_COMPOSE_NETWORK_DRIFT');
  return service;
}
function boundSecret(container){
  const target=environment(container).QQ_ADMIN_SECRET_FILE;
  if(!target?.startsWith('/')||target.includes('\0'))fail('PUBLIC_RELEASE_CHANNEL_SECRET_REFERENCE_REQUIRED');
  const matches=container.Mounts.filter(m=>m.Type==='bind'&&m.RW===false&&(target===m.Destination||target.startsWith(m.Destination.replace(/\/$/,'')+'/'))).sort((a,b)=>b.Destination.length-a.Destination.length);
  if(!matches.length)fail('PUBLIC_RELEASE_CHANNEL_SECRET_REFERENCE_REQUIRED');
  const mount=matches[0],source=path.resolve(mount.Source,'.'+target.slice(mount.Destination.length));
  if(target===mount.Destination)return fileReceipt(mount.Source);
  const base=fs.realpathSync(mount.Source),resolved=fs.realpathSync(source),relative=path.relative(base,resolved);
  if(relative.startsWith('..')||path.isAbsolute(relative))fail('PUBLIC_RELEASE_CHANNEL_SECRET_PATH_ESCAPE');
  return fileReceipt(resolved);
}
function databaseBinding(client,database,key){
  let url;try{url=new URL(environment(client)[key]);}catch{fail('PUBLIC_RELEASE_DATABASE_REFERENCE_REQUIRED');}
  const name=decodeURIComponent(url.pathname.slice(1)),user=decodeURIComponent(url.username),port=Number(url.port||5432);
  if(!['postgres:','postgresql:'].includes(url.protocol)||!/^[_A-Za-z][_A-Za-z0-9]*$/.test(name)||!/^[_A-Za-z][_A-Za-z0-9]*$/.test(user)||
    !Number.isSafeInteger(port)||port<1||port>65535||['host','hostaddr','port','user','password','dbname','database','service'].some(k=>url.searchParams.has(k)))fail('PUBLIC_RELEASE_DATABASE_IDENTITY_INVALID');
  const host=url.hostname.replace(/^\[|\]$/g,''),networks=Object.entries(database.NetworkSettings.Networks).filter(([network,n])=>
    client.NetworkSettings.Networks[network]&&[database.Name.replace(/^\//,''),...n.Aliases??[],n.IPAddress,n.GlobalIPv6Address].includes(host));
  if(networks.length!==1)fail('PUBLIC_RELEASE_DATABASE_NETWORK_BINDING_REQUIRED');
  return {container:database.Name.replace(/^\//,''),id:database.Id,network:networks[0][0],host,port,database:name,user,credentialsPrinted:false};
}
export function preparePublicReleaseReview({spec,manifest,record,run=metadataDocker}){
  if(Number(process.versions.node.split('.')[0])!==22)fail('PUBLIC_RELEASE_EXISTING_NODE22_REQUIRED');
  if(fs.existsSync(record))fail('PUBLIC_RELEASE_NEW_PRIVATE_RECORD_REQUIRED');
  if(spec?.schemaVersion!=='agent-public-production-spec-v1'||manifest?.schemaVersion!=='agent-public-production-release-v1'||
    Object.keys(spec.roles??{}).sort().join(',')!==expectedRoles.join(',')||manifest.stream!=='agent-common-v1'||
    !['api','qq','web'].every(role=>imageId(manifest.images?.[role]?.id))||manifest.privateDomainImplementationIncluded!==false)fail('PUBLIC_RELEASE_SPEC_OR_MANIFEST_REQUIRED');
  const names=Object.values(spec.roles);
  if(names.some(n=>typeof n!=='string'||!/^[-A-Za-z0-9_.]+$/.test(n))||new Set(names).size!==4||
    !Array.isArray(spec.writers)||!['api','executor','qq'].every(role=>spec.writers.includes(spec.roles[role]))||new Set(spec.writers).size!==spec.writers.length||
    !Array.isArray(spec.oldLocks)||spec.oldLocks.length!==3||new Set(spec.oldLocks).size!==3||
    !Array.isArray(spec.closedServices)||spec.closedServices.length!==2||new Set(spec.closedServices).size!==spec.closedServices.length||
    Object.keys(spec.databases??{}).sort().join(',')!=='api,qq'||!spec.gateway||!spec.loginVolume)fail('PUBLIC_RELEASE_SCOPE_REVIEW_REQUIRED');
  const hostInputs=[fileReceipt(process.execPath),fileReceipt(fileURLToPath(import.meta.url)),
    fileReceipt(path.join(import.meta.dirname,'agent-public-release-common.mjs')),fileReceipt(path.join(import.meta.dirname,'agent-public-replacement-profile.mjs'))];
  const metadata=(args,options)=>{assertMetadataDockerArgs(args);return run(args,options);};
  const ids=metadata(['ps','-aq']).trim().split(/\s+/).filter(Boolean);
  if(!ids.length)fail('PUBLIC_RELEASE_ORIGINAL_INVENTORY_REQUIRED');
  const containers=JSON.parse(metadata(['inspect',...ids])),byName=new Map(containers.map(c=>[c.Name?.replace(/^\//,''),c]));
  if(byName.size!==containers.length||containers.some(c=>!c?.Id||!c.Config))fail('PUBLIC_RELEASE_ORIGINAL_INVENTORY_INVALID');
  const get=name=>{const c=byName.get(name);if(!c)fail('PUBLIC_RELEASE_DECLARED_CONTAINER_MISSING');return c;};
  const api=get(spec.roles.api),web=get(spec.roles.web),qq=get(spec.roles.qq),executor=get(spec.roles.executor),gateway=get(spec.gateway);
  const protectedNames=[spec.gateway,...Object.values(spec.databases),...spec.closedServices];
  if(protectedNames.some(name=>names.includes(name))||spec.writers.some(name=>protectedNames.includes(name)))fail('PUBLIC_RELEASE_PROTECTED_SCOPE_OVERLAP');
  if(new Set(Object.values(spec.databases)).size!==2)fail('PUBLIC_RELEASE_DISTINCT_DATABASE_CONTAINERS_REQUIRED');
  for(const name of protectedNames)get(name);
  for(const name of spec.closedServices){const c=get(name);if(c.State.Running)fail('PUBLIC_RELEASE_CLOSED_SERVICE_RUNNING');assertClosedDomains(c);}
  if(!gateway.State.Running||gateway.Mounts.filter(m=>m.Destination==='/data'&&m.Type==='volume'&&m.Name===spec.loginVolume).length!==1)fail('PUBLIC_RELEASE_ORIGINAL_LOGIN_VOLUME_REQUIRED');
  const ae=environment(api),ee=environment(executor),qe=environment(qq);
  if(ae.AGENT_INTERACTIONS_ENABLED!=='true'||ee.AGENT_INTERACTIONS_ENABLED!=='true'||
    !ae.AGENT_INTERACTIONS_AGENT_USER_ID||ae.AGENT_INTERACTIONS_AGENT_USER_ID!==ee.AGENT_INTERACTIONS_AGENT_USER_ID||
    !ae.AGENT_SECRET_ENCRYPTION_KEY||ae.AGENT_SECRET_ENCRYPTION_KEY!==ee.AGENT_SECRET_ENCRYPTION_KEY||qe.AGENT_SECRET_ENCRYPTION_KEY||
    qe.QQ_ADMIN_AGENT_USER_ID!==ae.AGENT_INTERACTIONS_AGENT_USER_ID||
    !ae.DATABASE_URL||ae.DATABASE_URL!==ee.DATABASE_URL)fail('PUBLIC_RELEASE_EXISTING_AUTHORITY_BINDING_REQUIRED');
  const databaseBindings={api:databaseBinding(api,get(spec.databases.api),'DATABASE_URL'),qq:databaseBinding(qq,get(spec.databases.qq),'QQ_DATABASE_URL')};
  const aSecret=boundSecret(api),qSecret=boundSecret(qq);if(aSecret.realPath!==qSecret.realPath||aSecret.sha256!==qSecret.sha256)fail('PUBLIC_RELEASE_SHARED_CHANNEL_SECRET_MISMATCH');
  const processEnvironment=reviewComposeEnvironment(web,api),roles=[],inputFiles=new Map();
  const oldLocks=spec.oldLocks.map(filename=>{
    const receipt=fileReceipt(filename);if(receipt.bytes>2*1024**2)fail('PUBLIC_RELEASE_OLD_LOCK_REVIEW_REQUIRED');
    let value;try{value=JSON.parse(fs.readFileSync(receipt.realPath));}catch{fail('PUBLIC_RELEASE_OLD_LOCK_REVIEW_REQUIRED');}
    if(value.executionLocked!==true)fail('PUBLIC_RELEASE_OLD_LOCK_REVIEW_REQUIRED');return receipt;
  });
  if(new Set(oldLocks.map(r=>r.realPath)).size!==3)fail('PUBLIC_RELEASE_DISTINCT_OLD_LOCKS_REQUIRED');
  for(const receipt of [...hostInputs,aSecret,...oldLocks])inputFiles.set(receipt.path,receipt);
  const projects=new Set(names.map(name=>get(name).Config.Labels?.['com.docker.compose.project']));
  for(const c of containers){
    const name=c.Name.replace(/^\//,''),command=[...c.Config.Entrypoint??[],...c.Config.Cmd??[]].join(' ');
    if(c.State.Running&&projects.has(c.Config.Labels?.['com.docker.compose.project'])&&
      /agent[-/].*(?:worker|scheduler)|researcher-worker|qq-channel\/src\/cli|api\/src\/server/.test(command)&&!spec.writers.includes(name))fail('PUBLIC_RELEASE_UNLISTED_WRITER');
  }
  for(const name of spec.writers){const c=get(name);assertClosedDomains(c);if(!c.State.Running||c.State.Paused)fail('PUBLIC_RELEASE_WRITER_STATE_REVIEW_REQUIRED');}
  for(const role of expectedRoles){
    const c=get(spec.roles[role]);if(!c.State.Running||c.State.Paused)fail('PUBLIC_RELEASE_RUNNING_ROLE_REQUIRED');assertClosedDomains(c);assertNoCodeMaskingMounts(c);
    const compose=composeReference(c);
    for(const filename of [...compose.files,...compose.envFiles]){const receipt=fileReceipt(filename);inputFiles.set(receipt.path,receipt);}
    const model=decodeComposeConfig(JSON.parse(metadata([...compose.args,'config','--format','json'],{cwd:compose.directory,env:processEnvironment})));
    const service=model.services?.[compose.service];if(!service?.image)fail('PUBLIC_RELEASE_COMPOSE_SERVICE_REQUIRED');
    const baseImage=JSON.parse(metadata(['image','inspect',service.image]))[0];validateService(c,compose,model,baseImage);
    const targetId=manifest.images[role==='executor'?'api':role].id,target=JSON.parse(metadata(['image','inspect',targetId]))[0];
    if(target.Id!==targetId)fail('PUBLIC_RELEASE_TARGET_IMAGE_UNAVAILABLE');
    const targetEnvironment=publicReplacementEnvironment({role,source:c,sourceImage:baseImage,targetImage:target,serviceEnvironment:service.environment??{}});
    // The executor must materialize this complete environment; starting the
    // target with its bare image defaults is never an approved replacement.
    roles.push({role,container:c.Name.replace(/^\//,''),original:containerReceipt(c),compose,environment:environment(c),targetImage:targetId,
      originalImageDefaults:environment(baseImage),targetImageDefaults:environment(target),plannedTargetEnvironment:targetEnvironment});
  }
  if(!executor.Config.Cmd?.includes('apps/api/src/agent-interaction-worker-cli.mjs'))fail('PUBLIC_RELEASE_TARGETED_EXECUTOR_REQUIRED');
  const protectedContainers=containers.filter(c=>!names.includes(c.Name.replace(/^\//,''))).map(containerReceipt);
  const afterIds=metadata(['ps','-aq']).trim().split(/\s+/).filter(Boolean),after=JSON.parse(metadata(['inspect',...afterIds])).map(containerReceipt);
  const before=containers.map(containerReceipt);
  if(canonical(before.sort((a,b)=>a.id.localeCompare(b.id)))!==canonical(after.sort((a,b)=>a.id.localeCompare(b.id))))fail('PUBLIC_RELEASE_INVENTORY_CHANGED_DURING_REVIEW');
  for(const receipt of inputFiles.values())verifyFileReceipt(receipt);
  const state={schemaVersion:'agent-public-release-review-v1',executionLocked:true,createdAt:new Date().toISOString(),
    spec,manifestSha256:digest(manifest),roles,protectedContainers,writers:spec.writers.map(name=>containerReceipt(get(name))),
    retainedWriters:spec.writers.filter(name=>!names.includes(name)).map(name=>containerReceipt(get(name))),
    inputFiles:[...inputFiles.values()],oldLocks,databaseBindings,hostInputs,nodeVersion:process.version,gateway:containerReceipt(gateway),loginVolume:spec.loginVolume,
    authorityModified:false,databaseReadsPending:true,writerBarrierPending:true,commandsGenerated:false};
  createPrivateRecord(record,state);
  return {result:'PUBLIC_RELEASE_METADATA_REVIEW_PREPARED',record:path.resolve(record),executionLocked:true,
    updateRoles:expectedRoles,writerCount:state.writers.length,retainedWriterCount:state.retainedWriters.length,protectedContainers:protectedContainers.length,oldLocksRetained:spec.oldLocks.length,
    databaseReadsPending:true,writerBarrierPending:true,commandsGenerated:false,servicesRestarted:false,oldTasksRetried:false,onlineChanged:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{const [command,specFile,manifestFile,record]=process.argv.slice(2);if(command!=='prepare'||!record)fail('PUBLIC_RELEASE_REVIEW_PREPARE_ARGUMENTS_REQUIRED');
    console.log(JSON.stringify(preparePublicReleaseReview({spec:JSON.parse(fs.readFileSync(specFile)),manifest:JSON.parse(fs.readFileSync(manifestFile)),record})));
  }catch(error){console.error(JSON.stringify({result:'PUBLIC_RELEASE_REVIEW_STOPPED',code:/^[A-Z0-9_]+$/.test(error.code??'')?error.code:'PUBLIC_RELEASE_REVIEW_FAILED',servicesRestarted:false,oldTasksRetried:false}));process.exitCode=1;}
}
