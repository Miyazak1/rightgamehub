// Pure native-gateway preservation contracts. No Docker, database, login,
// process repair or publication CLI. Generated Compose context is reviewed by
// the host release layer; this projection compares the stable service payload.
import {digest,environment} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
export function gatewayComparable(c,originalFlag){
 if(!['0','1'].includes(originalFlag))fail('GATEWAY_PROCESS_FLAG_INVALID');environment(c);
 const config=structuredClone(c.Config);for(const key of ['Hostname','Image','AttachStdin','AttachStdout','AttachStderr'])delete config[key];
 config.Env=config.Env.map(value=>value.startsWith('NAPCAT_DISABLE_MULTI_PROCESS=')?'NAPCAT_DISABLE_MULTI_PROCESS='+originalFlag:value).sort();
 config.Labels=Object.fromEntries(Object.entries(config.Labels??{}).filter(([key])=>!key.startsWith('com.docker.compose.')));
 const host=structuredClone(c.HostConfig);if(host.Binds)host.Binds.sort();if(host.Mounts)host.Mounts.sort((a,b)=>String(a.Target).localeCompare(String(b.Target)));
 return {image:c.Image??c.Config.Image,config,host,mounts:c.Mounts.map(m=>[m.Type,m.Name??'',m.Source,m.Destination,m.RW]).sort(),networks:Object.entries(c.NetworkSettings.Networks??{}).map(([name,value])=>[name,(value.Aliases??[]).slice().sort()]).sort()};
}
export async function gatewayModeSequence(actions){for(const step of ['preflight','record','warmBackup','recheck','stop','coldBackup','start','verify'])await actions[step]();}
export function assertGatewayPorts(container,service){
 const expected={};for(const port of service.ports??[]){
  if(!port||typeof port!=='object'||!Number.isSafeInteger(port.target)||port.target<1||port.target>65535||!/^\d+$/.test(String(port.published??''))||Number(port.published)<1||Number(port.published)>65535)fail('CONCRETE_MANAGEMENT_PORT_REQUIRED');
  if(port.target===6099&&!['127.0.0.1','::1','[::1]'].includes(port.host_ip))fail('LOCAL_MANAGEMENT_PORT_REQUIRED');
  const key=port.target+'/'+(port.protocol??'tcp');(expected[key]??=[]).push({HostIp:port.host_ip??'0.0.0.0',HostPort:String(port.published)});
 }
 const sorted=value=>Object.fromEntries(Object.entries(value??{}).map(([key,rows])=>{if(!Array.isArray(rows))fail('CONCRETE_MANAGEMENT_PORT_REQUIRED');return[key,rows.slice().sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))];}));
 if(digest(sorted(container.HostConfig.PortBindings))!==digest(sorted(expected)))fail('DECLARED_MANAGEMENT_PORT_MISMATCH');
}
export function assertGatewayUlimits(container,service){
 const limit=n=>Number.isSafeInteger(n)&&n>=-1;
 for(const [name,value]of Object.entries(service.ulimits??{})){
  let soft,hard;if(typeof value==='number')soft=hard=value;
  else if(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>['single','soft','hard'].includes(k))){
   if(Object.hasOwn(value,'single')){if(Object.hasOwn(value,'soft')||Object.hasOwn(value,'hard'))fail('ULIMIT_FORMAT_REVIEW_REQUIRED');soft=hard=value.single;}
   else{soft=Object.hasOwn(value,'soft')?value.soft:0;hard=Object.hasOwn(value,'hard')?value.hard:0;}
  }else fail('ULIMIT_FORMAT_REVIEW_REQUIRED');
  if(!limit(soft)||!limit(hard))fail('ULIMIT_FORMAT_REVIEW_REQUIRED');const actual=container.HostConfig.Ulimits?.find(v=>v.Name===name);if(!actual||actual.Soft!==soft||actual.Hard!==hard)fail('DECLARED_ULIMIT_MISMATCH');
 }
}
