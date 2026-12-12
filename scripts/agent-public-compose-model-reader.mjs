// Caller-scoped Compose model reader. It performs no I/O without the supplied
// metadata runner and never mutates a caller role, service, record or database.
import path from 'node:path';
import {PublicDomainReviewReader} from './agent-public-domain-review-reader.mjs';
import {environment,decodeComposeConfig} from './agent-public-release-common.mjs';
import {fingerprint} from './agent-public-historical-compose-context-contracts.mjs';
import {assertReadOnlyDocker} from './agent-public-historical-review-safety-contracts.mjs';
const fail=code=>{throw Error(code);},equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b),sorted=o=>Object.entries(o).sort(([a],[b])=>a.localeCompare(b));
export class PublicComposeModelReviewReader extends PublicDomainReviewReader {
 constructor(record,{run,env,allowBase=false,overlays=[]}={}){
  super(record,{run});if(!env||typeof env!=='object'||Array.isArray(env)||Object.values(env).some(v=>typeof v!=='string'))fail('EXPLICIT_COMPOSE_ENVIRONMENT_REQUIRED');
  if(typeof allowBase!=='boolean'||!Array.isArray(overlays)||overlays.some(p=>typeof p!=='string'||!/^[a-z][-a-z0-9]*\.json$/.test(p))||new Set(overlays).size!==overlays.length)fail('EXPLICIT_COMPOSE_OVERLAY_SCOPE_REQUIRED');
  this.processEnv={...env};this.state={databases:{}};Object.defineProperties(this,{allowedOverlays:{value:Object.freeze(overlays.slice())},baseAllowed:{value:allowBase}});
 }
 model(role,overlay=null){
  if(overlay===null?!this.baseAllowed:!this.allowedOverlays.includes(overlay))fail('COMPOSE_OVERLAY_NOT_ALLOWED');
  if(!role?.compose||!Array.isArray(role.compose.args)||role.compose.args[0]!=='compose'||role.compose.args.some(v=>typeof v!=='string'||v.includes('\0'))||typeof role.compose.directory!=='string'||!path.isAbsolute(role.compose.directory)||!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(role.compose.service??''))fail('EXACT_COMPOSE_REFERENCE_REQUIRED');
  const args=[...role.compose.args,...(overlay===null?[]:['-f',path.join(this.record,overlay)]),'--profile','*','config','--format','json'];assertReadOnlyDocker(args);
  return decodeComposeConfig(JSON.parse(this.run(args,{cwd:role.compose.directory,env:this.processEnv})));
 }
 captureRole(role,overlay=null){
  const c=this.inspect(role.container),model=this.model(role,overlay),service=model.services?.[role.compose.service];if(!service?.image)fail('MODE_COMPOSE_SERVICE_REQUIRED');
  const images=JSON.parse(this.run(['image','inspect',service.image]));if(!Array.isArray(images)||images.length!==1||c.Image!==images[0].Id)fail('RECREATED_IMAGE_UNEXPECTED');const image=images[0],expected={...environment(image)};
  for(const [key,value]of Object.entries(service.environment??{})){if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)||!['string','number','boolean'].includes(typeof value))fail('MODE_COMPOSE_ENVIRONMENT_INVALID');expected[key]=String(value);}
  if(!equal(sorted(expected),sorted(environment(c))))fail('RECREATED_ENVIRONMENT_UNEXPECTED');
  if(c.Mounts.length!==(service.volumes??[]).length)fail('RECREATED_MOUNT_UNEXPECTED');for(const mount of c.Mounts){const spec=service.volumes?.find(v=>v.target===mount.Destination);if(!spec||(spec.type==='volume'?(model.volumes?.[spec.source]?.name??spec.source):spec.source)!==(mount.Type==='volume'?mount.Name:mount.Source)||Boolean(spec.read_only)===mount.RW)fail('RECREATED_MOUNT_UNEXPECTED');}
  const networks=Object.keys(c.NetworkSettings.Networks??{}).sort(),wanted=Object.keys(service.networks??{default:null}).map(n=>model.networks?.[n]?.name??n).sort();if(!equal(networks,wanted))fail('RECREATED_NETWORK_UNEXPECTED');
  const command=v=>Array.isArray(v)&&v.length===0?null:v??null;if(!equal(command(c.Config.Entrypoint),command(service.entrypoint??image.Config.Entrypoint))||!equal(command(c.Config.Cmd),command(service.command??image.Config.Cmd)))fail('RECREATED_COMMAND_UNEXPECTED');
  return{fingerprint:fingerprint(c),running:c.State.Running};
 }
}
