// Complete effective settings for a reviewed replacement. Pure validation:
// never creates/restarts a container or edits the original Compose files.
import path from 'node:path';
import {canonical,digest,environment,containerReceipt,assertClosedDomains,CLOSED_DOMAIN_KEYS,decodeComposeConfig} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const imageId=value=>/^sha256:[a-f0-9]{64}$/.test(value??'');
const metadataEnv=new Set(['NODE_VERSION','YARN_VERSION']);
const automaticLabelKeys=new Set(['com.docker.compose.config-hash','com.docker.compose.version','com.docker.compose.image','com.docker.compose.replace']);
const imageMetadataLabel=key=>key.startsWith('org.opencontainers.image.')||key.startsWith('org.label-schema.');
export function publicModeChanges(role,mode){
 if(!['api','executor','qq','web'].includes(role)||!['unified','guarded-compat'].includes(mode))fail('PUBLIC_REPLACEMENT_ROLE_OR_MODE_INVALID');
 if(['api','executor'].includes(role))return {AGENT_UNIFIED_ARCHITECTURE_MODE:mode,AGENT_SHARED_SESSIONS_ENABLED:String(mode==='unified'),AGENT_CONVERSATION_SUMMARY_ENABLED:String(mode==='unified'),AGENT_BANTER_ENABLED:'false'};
 if(role==='qq')return {QQ_AGENT_CONTEXT_ENABLED:'true',QQ_AGENT_SHARED_QUOTES_ENABLED:String(mode==='unified'),QQ_AGENT_BANTER_ENABLED:'false'};
 return {};
}
const sorted=values=>[...values].sort((a,b)=>canonical(a).localeCompare(canonical(b)));
function mountInventory(c){
 const mounts=c.Mounts??[],destinations=mounts.map(m=>m.Destination);
 if(new Set(destinations).size!==destinations.length||destinations.some(p=>typeof p!=='string'||!path.posix.isAbsolute(p)))fail('PUBLIC_REPLACEMENT_UNIQUE_MOUNT_TARGETS_REQUIRED');
 return sorted(mounts);
}
function hostSettings(c){
 mountInventory(c);
 const host=structuredClone(c.HostConfig);host.OomKillDisable=host.OomKillDisable??false;
 // Unique mount destinations make declaration order irrelevant. Sources,
 // access modes and every other binding option remain exact.
 if(Array.isArray(host.Binds))host.Binds=sorted(host.Binds);
 return host;
}
function effectivePorts(c){
 const rows=[];for(const [target,bindings]of Object.entries(c.NetworkSettings?.Ports??{}))for(const binding of bindings??[])rows.push({target,hostIp:binding.HostIp,hostPort:binding.HostPort});return sorted(rows);
}
function networks(c,{deferNetworkId=false}={}){
 return Object.entries(c.NetworkSettings?.Networks??{}).sort(([a],[b])=>a.localeCompare(b)).map(([name,n])=>({name,
  ...(deferNetworkId?{}:{networkId:n.NetworkID??null}),aliases:sorted(n.Aliases??[]),ipam:n.IPAMConfig??null,driverOptions:n.DriverOpts??null,links:sorted(n.Links??[])}));
}
function config(c){
 const result=structuredClone(c.Config);for(const key of ['Env','Labels','Image','Hostname','Volumes'])delete result[key];
 // Empty/root/0 select the same default Linux identity; an explicit GID or
 // other spelling remains exact. UID/GID evidence is checked separately.
 if(['','0','root'].includes(result.User??''))result.User='0';
 result.WorkingDir=result.WorkingDir||'/';result.StopSignal=result.StopSignal||'SIGTERM';
 for(const key of ['Cmd','Entrypoint'])if(Array.isArray(result[key])&&result[key].length===0)result[key]=null;
 if(!result.Healthcheck||canonical(result.Healthcheck.Test??[])===canonical(['NONE']))delete result.Healthcheck;
 return result;
}
function labels(c){return Object.fromEntries(Object.entries(c.Config.Labels??{}).filter(([key])=>!automaticLabelKeys.has(key)));}
function hostname(c){return c.Config.Hostname===c.Id.slice(0,12)?{generated:true}:{generated:false,value:c.Config.Hostname};}
function resolvedBindings(c){
 const host=hostSettings(c),effective=c.NetworkSettings?.Ports??{};
 for(const [port,bindings]of Object.entries(host.PortBindings??{}))for(const binding of bindings??[]){
  if(binding.HostPort===''||binding.HostPort==='0'||!/^\d+$/.test(binding.HostPort)){
   const actual=(effective[port]??[]).filter(b=>!binding.HostIp||binding.HostIp===b.HostIp),ports=[...new Set(actual.map(b=>b.HostPort))];
   if(ports.length!==1||!/^\d+$/.test(ports[0])||Number(ports[0])<1||Number(ports[0])>65535)fail('PUBLIC_REPLACEMENT_EFFECTIVE_PORT_REQUIRED');binding.HostPort=ports[0];
  }
 }
 return host;
}
function uidProof(proof,source,target,sourceUser,groupAdd){
 if(proof?.sourceImage!==source||proof.targetImage!==target||proof.user!==sourceUser||
  canonical(proof.groupAdd??[])!==canonical(groupAdd??[])||
  !['uid','gid'].every(key=>Number.isSafeInteger(proof.source?.[key])&&proof.source[key]>=0&&proof.source[key]===proof.target?.[key])||
  !['source','target'].every(side=>Array.isArray(proof[side]?.groups)&&proof[side].groups.length>0&&proof[side].groups.every(n=>Number.isSafeInteger(n)&&n>=0)&&proof[side].groups.includes(proof[side].gid))||
  canonical(sorted([...new Set(proof.source.groups)]))!==canonical(sorted([...new Set(proof.target.groups)])))fail('PUBLIC_REPLACEMENT_UID_GID_PROOF_REQUIRED');
 return {uid:proof.source.uid,gid:proof.source.gid,groups:sorted([...new Set(proof.source.groups)])};
}
// One environment contract for metadata review and the eventual complete
// replacement model. Only inherited Node/Yarn version metadata follows an
// image update; authority, limits and all other existing values stay pinned.
export function publicReplacementEnvironment({role,mode=null,source,sourceImage,targetImage,serviceEnvironment={}}){
 publicModeChanges(role,mode??'guarded-compat');
 if(sourceImage?.Id!==source?.Image||!imageId(source?.Image)||!imageId(targetImage?.Id)||Object.getPrototypeOf(serviceEnvironment)!==Object.prototype)fail('PUBLIC_REPLACEMENT_SOURCE_ENVIRONMENT_REQUIRED');
 const original=environment(source),oldDefaults=environment(sourceImage),nextDefaults=environment(targetImage),expected={...original,...(mode===null?{}:publicModeChanges(role,mode))};
 for(const key of CLOSED_DOMAIN_KEYS)if(key in original||key in nextDefaults)expected[key]='false';
 for(const [key,value]of Object.entries(nextDefaults)){
  if(metadataEnv.has(key)&&!Object.hasOwn(serviceEnvironment,key)&&original[key]===oldDefaults[key])expected[key]=value;
  else if(!Object.hasOwn(expected,key))fail('PUBLIC_REPLACEMENT_NEW_IMAGE_DEFAULT_REVIEW_REQUIRED');
 }
 for(const [key,value]of Object.entries(serviceEnvironment))if(!['string','number','boolean'].includes(typeof value)||String(value)!==original[key])fail('PUBLIC_REPLACEMENT_SOURCE_ENVIRONMENT_DRIFT');
 return expected;
}
export function createPublicReplacementProfile({role,mode,source,sourceImage,targetImage,serviceEnvironment={},serviceLabels={},identity,replacementComposeFiles=null}){
 const changes=publicModeChanges(role,mode);
 if(!imageId(source?.Image)||sourceImage?.Id!==source.Image||!imageId(targetImage?.Id)||!source.State?.Running||source.State.Paused||
  !source.Config||!source.HostConfig||!source.NetworkSettings?.Networks||source.HostConfig.ContainerIDFile||source.HostConfig.AutoRemove||source.HostConfig.PublishAllPorts)fail('PUBLIC_REPLACEMENT_SOURCE_REVIEW_REQUIRED');
 assertClosedDomains(source);
 if(Object.getPrototypeOf(serviceEnvironment)!==Object.prototype||Object.getPrototypeOf(serviceLabels)!==Object.prototype||
  Object.values(serviceLabels).some(v=>typeof v!=='string')||Object.keys(serviceLabels).some(k=>k.startsWith('com.docker.compose.')))fail('PUBLIC_REPLACEMENT_COMPOSE_VALUES_INVALID');
 const expected=publicReplacementEnvironment({role,mode,source,sourceImage,targetImage,serviceEnvironment});
 const sourceLabels=source.Config.Labels??{},oldLabels=sourceImage.Config?.Labels??{},newLabels=targetImage.Config?.Labels??{};
 const expectedLabels={...sourceLabels};
 for(const [key,value]of Object.entries(oldLabels))if(imageMetadataLabel(key)&&sourceLabels[key]===value&&!Object.hasOwn(serviceLabels,key))delete expectedLabels[key];
 for(const [key,value]of Object.entries(newLabels)){
  if(key.startsWith('com.docker.compose.'))fail('PUBLIC_REPLACEMENT_IMAGE_LABEL_REVIEW_REQUIRED');
  if(imageMetadataLabel(key)&&!Object.hasOwn(serviceLabels,key))expectedLabels[key]=value;
  else if(!Object.hasOwn(sourceLabels,key))fail('PUBLIC_REPLACEMENT_IMAGE_LABEL_REVIEW_REQUIRED');
 }
 for(const key of automaticLabelKeys)delete expectedLabels[key];
 // This publisher recreates one reviewed service with --no-deps. Compose's
 // generated dependency label becomes empty; the complete model's dependency
 // definitions remain unchanged and its protected processes are not touched.
 expectedLabels['com.docker.compose.depends_on']='';
 if(replacementComposeFiles!==null){
  if(!sourceLabels['com.docker.compose.project.config_files']||!Array.isArray(replacementComposeFiles)||replacementComposeFiles.length!==1||replacementComposeFiles.some(p=>typeof p!=='string'||/[\0\r\n,]/.test(p)||!(path.posix.isAbsolute(p)||path.win32.isAbsolute(p))))fail('PUBLIC_REPLACEMENT_CONFIG_PROVENANCE_REQUIRED');
  expectedLabels['com.docker.compose.project.config_files']=replacementComposeFiles.join(',');
 }
 // A source override identical to the old image label is still user-owned.
 for(const [key,value]of Object.entries(serviceLabels))if(sourceLabels[key]!==value)fail('PUBLIC_REPLACEMENT_SOURCE_LABEL_DRIFT');
 const ids=uidProof(identity,source.Image,targetImage.Id,source.Config.User??'',source.HostConfig.GroupAdd);
 const profile={schemaVersion:'agent-public-replacement-profile-v1',role,mode,source:containerReceipt(source),targetImage:targetImage.Id,
  environment:expected,changes,config:config(source),hostname:hostname(source),labels:expectedLabels,
  hostConfig:resolvedBindings(source),mounts:mountInventory(source),networks:networks(source),ports:effectivePorts(source),identity:ids,
  sourceImage:sourceImage.Id,sourceUser:source.Config.User??'',sourceHealthcheck:source.Config.Healthcheck??null,replacementComposeFiles,
  sourceDigest:digest(source),sourceImageDigest:digest(sourceImage),targetImageDigest:digest(targetImage)};
 return profile;
}
// Dollar escaping is for Compose interpolation, never shell quoting. Values
// remain structured JSON; no credential is embedded in a shell command.
export function replacementComposeSettings({profile,service}){
 if(profile?.schemaVersion!=='agent-public-replacement-profile-v1'||!/^[-A-Za-z0-9_.]+$/.test(service??''))fail('PUBLIC_REPLACEMENT_COMPOSE_SERVICE_REQUIRED');
 const escape=value=>String(value).replaceAll('$',()=> '$$'),ports=[];
 for(const [binding,values]of Object.entries(profile.hostConfig.PortBindings??{})){
  const match=binding.match(/^(\d+)\/(tcp|udp|sctp)$/);if(!match)fail('PUBLIC_REPLACEMENT_PORT_PROTOCOL_INVALID');
  for(const value of values??[])ports.push({target:Number(match[1]),published:value.HostPort,protocol:match[2],...(value.HostIp?{host_ip:value.HostIp}:{})});
 }
 const settings={image:profile.targetImage,environment:Object.fromEntries(Object.entries(profile.environment).map(([k,v])=>[k,escape(v)])),
  command:(profile.config.Cmd??[]).map(escape),entrypoint:(profile.config.Entrypoint??[]).map(escape),user:escape(profile.sourceUser||'0'),working_dir:escape(profile.config.WorkingDir),
  stop_signal:profile.config.StopSignal,labels:Object.fromEntries(Object.entries(profile.labels).filter(([k])=>!k.startsWith('com.docker.compose.')).map(([k,v])=>[k,escape(v)])),ports};
 const health=profile.sourceHealthcheck;
 if(!profile.hostname.generated)settings.hostname=escape(profile.hostname.value);
 if(!health||canonical(health.Test??[])===canonical(['NONE']))settings.healthcheck={disable:true};
 else{
  settings.healthcheck={test:health.Test.map(escape)};
  for(const [key,name]of [['Interval','interval'],['Timeout','timeout'],['StartPeriod','start_period'],['StartInterval','start_interval']])if(health[key])settings.healthcheck[name]=String(health[key])+'ns';
  if(health.Retries)settings.healthcheck.retries=health.Retries;
 }
 if(Number.isInteger(profile.config.StopTimeout))settings.stop_grace_period=String(profile.config.StopTimeout)+'s';
 return {services:{[service]:settings}};
}
// Produce one complete private Compose model. Do not stack this onto the old
// files with -f: Compose merges port arrays and could retain the old dynamic
// binding alongside the fixed one. The original files remain unmodified.
export function materializeReplacementCompose({model,profiles}){
 if(!model?.services||Object.getPrototypeOf(model.services)!==Object.prototype||!profiles||Object.getPrototypeOf(profiles)!==Object.prototype||!Object.keys(profiles).length)fail('PUBLIC_REPLACEMENT_COMPLETE_MODEL_REQUIRED');
 const result=structuredClone(model),effective=decodeComposeConfig(model);
 for(const [service,profile]of Object.entries(profiles)){
  const original=result.services[service];if(!original)fail('PUBLIC_REPLACEMENT_ORIGINAL_SERVICE_REQUIRED');
  const settings=replacementComposeSettings({profile,service}).services[service];
  // Pin bind sources to Docker's observed daemon-side identity, rather than
  // guessing host aliases. On Desktop a Windows declaration can become a
  // Linux path when started. Using the already observed source prevents that
  // pre-start ambiguity without teaching the validator any path equivalence.
  if(original.volumes)original.volumes=original.volumes.map(volume=>{
   if(volume.type!=='bind')return volume;
   const matches=profile.mounts.filter(m=>m.Type==='bind'&&m.Destination===volume.target);
   if(matches.length!==1||Boolean(volume.read_only)!==!matches[0].RW||!(path.posix.isAbsolute(matches[0].Source)||path.win32.isAbsolute(matches[0].Source)))fail('PUBLIC_REPLACEMENT_BIND_IDENTITY_REQUIRED');
   return {...volume,source:String(matches[0].Source).replaceAll('$',()=> '$$')};
  });
  for(const port of settings.ports){
   const originalPorts=effective.services[service].ports??[],candidates=originalPorts.filter(p=>Number(p.target)===port.target&&(p.protocol??'tcp')===port.protocol&&
    (p.host_ip??'')===(port.host_ip??'')&&(!p.published||p.published==='0'||String(p.published)===port.published||
     /^\d+-\d+$/.test(String(p.published))&&Number(port.published)>=Number(String(p.published).split('-')[0])&&Number(port.published)<=Number(String(p.published).split('-')[1])));
   if(candidates.length!==1)fail('PUBLIC_REPLACEMENT_PORT_METADATA_REVIEW_REQUIRED');
   Object.assign(port,{...original.ports[originalPorts.indexOf(candidates[0])],...port});
  }
  Object.assign(original,settings);
 }
 return result;
}
export function assertPublicReplacementProfile({profile,container,running}){
 if(profile?.schemaVersion!=='agent-public-replacement-profile-v1'||typeof running!=='boolean'||
  container?.Image!==profile.targetImage||!/^[a-f0-9]{64}$/.test(container.Id??'')||container.Id===profile.source.id||container.Name!=='/'+profile.source.name||container.State?.Running!==running||container.State.Paused)fail('PUBLIC_REPLACEMENT_IDENTITY_MISMATCH');
 assertClosedDomains(container);
 if(container.Config.Labels?.['com.docker.compose.replace']!==profile.source.name)fail('PUBLIC_REPLACEMENT_SOURCE_MARKER_INVALID');
 const host=hostSettings(container);
 const actual={environment:{...environment(container)},config:config(container),hostname:hostname(container),labels:labels(container),hostConfig:container.HostConfig,
  mounts:mountInventory(container),networks:networks(container,{deferNetworkId:!running}),...(running?{ports:effectivePorts(container)}:{})};
 const expected={environment:profile.environment,config:profile.config,hostname:profile.hostname,labels:profile.labels,hostConfig:profile.hostConfig,mounts:profile.mounts,
  networks:running?profile.networks:profile.networks.map(({networkId,...entry})=>entry),...(running?{ports:profile.ports}:{})};
 actual.hostConfig=host;
 if(canonical(actual)!==canonical(expected)){
  const changed=Object.keys(expected).filter(k=>canonical(actual[k])!==canonical(expected[k]));
  throw Object.assign(Error('PUBLIC_REPLACEMENT_SETTINGS_MISMATCH'),{code:'PUBLIC_REPLACEMENT_SETTINGS_MISMATCH',changedCategories:changed});
 }
 return {matches:true,role:profile.role,sourceId:profile.source.id,targetId:container.Id,sourceImage:profile.source.image,targetImage:profile.targetImage,
  allHostSettingsPreserved:true,persistentMountsPreserved:true,networkAndPublishedBindingsPreserved:running,preStartOnly:!running,
  rawEnvironmentPrinted:false,readyToDeploy:false};
}
