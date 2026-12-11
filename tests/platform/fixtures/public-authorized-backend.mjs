// Synthetic controller backend only. The old locked source is checked as data,
// never imported. No subprocess or network access is provided by this module.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import{createHash}from'node:crypto';
import {createCutoverBackend} from './public-cutover-backend.mjs';
import {Cutover,PAPER_KEYS} from '../../../scripts/agent-public-cutover.mjs';
import {CUTOVER_LAUNCHER_FILE} from '../../../scripts/agent-public-cutover-bundle.mjs';
import {OBSERVATION_PROTECTED_IDENTITIES_FILE,parseObservationProtectedIdentities} from '../../../scripts/agent-public-observation-closed-controls.mjs';
import {AUTHORIZED_CONTROL_FILE,parseAuthorizedReadonlyControls} from '../../../scripts/agent-public-authorized-controls.mjs';
const closed=parseObservationProtectedIdentities(fs.readFileSync(new URL('../../../'+OBSERVATION_PROTECTED_IDENTITIES_FILE,import.meta.url))),controls=parseAuthorizedReadonlyControls(fs.readFileSync(new URL('../../../'+AUTHORIZED_CONTROL_FILE,import.meta.url))),sha=b=>createHash('sha256').update(b).digest('hex');
export const AUTHORIZED_FIXTURE_ROOT='/www/backup/gamehub';
export const AUTHORIZED_FIXTURE_RECORDS=['agent-cutover-files-20261122-r1','agent-cutover-files-post-paper-20261122-r1','agent-cutover-files-post-paper-20261123-r2'];
export function createAuthorizedBackend(root,manifest){
 const backend=createCutoverBackend(root,manifest),{state,names,base}=backend,oldNames={...names},off=Object.fromEntries(PAPER_KEYS.map(k=>[k,'false']));
 Object.assign(names,{api:'gamehub-production-api-1',web:'gamehub-production-web-1',worker:'mooyu-qq-worker-1',scheduler:'gamehub-production-agent-blog-public-scheduler-1',paper:closed.workers[0],'agent-interactions':'synthetic-authorized-executor'});
 for(const [role,old]of Object.entries(oldNames)){const c=state.containers[old];if(c){delete state.containers[old];c.Name='/'+names[role];state.containers[names[role]]=c;}}
 Object.assign(base.services.paper,{environment:off,entrypoint:['node','-e','process.exit(0)'],command:[],profiles:['paper-disabled'],restart:'no'});
 const first=state.containers[names.paper];first.Config.Env=Object.entries(off).map(([k,v])=>k+'='+v);first.Config.Entrypoint=['node','-e','process.exit(0)'];first.Config.Cmd=null;first.HostConfig.RestartPolicy.Name='no';first.State.Running=false;
 const outside=structuredClone(first);outside.Name='/'+closed.workers[1];outside.Id='synthetic-outside-closed';outside.Config.Labels={...outside.Config.Labels,'com.docker.compose.project':'synthetic-desktop','com.docker.compose.service':'closed-fixture'};outside.Config.Env.push(closed.admission.flag+'='+closed.admission.expected);state.containers[closed.workers[1]]=outside;
 const desktop=structuredClone(state.containers[names.web]);desktop.Name='/'+closed.admission.container;desktop.Id='synthetic-desktop-api';desktop.Config.Labels={...desktop.Config.Labels,'com.docker.compose.project':'synthetic-desktop'};desktop.Config.Env.push(closed.admission.flag+'='+closed.admission.expected);state.containers[closed.admission.container]=desktop;
 fs.writeFileSync(path.join(root,'compose.json'),JSON.stringify(base));
 backend.spec.roles=backend.spec.roles.map(row=>({...row,container:names[row.role]}));state.mode='good';
 const originalRun=backend.run;
 backend.run=(args,options={})=>{
  const custom=value=>{state.operations.push(structuredClone(args));return typeof value==='string'?value:JSON.stringify(value);};
  if(args[0]==='ps'&&!args.includes('--filter'))return custom(Object.values(state.containers).map(c=>c.Id).join('\n'));
  if(args[0]==='inspect'&&args.length>2)return custom(args.slice(1).map(name=>{const c=state.containers[name]??Object.values(state.containers).find(c=>c.Id===name);assert(c,name);return c;}));
  if(args[0]==='exec'&&args.includes('node')){
   assert.equal(args.length,5);assert.equal(args[3],'-e');
   if(args[1]===closed.admission.container){assert.equal(args[4],controls.desktopReadyProbe);return custom(state.mode==='desktop-unhealthy'?'NOT_READY':'READY_PAPER_OFF');}
   assert.equal(args[1],names.api);assert(args[4].startsWith("fetch('http://127.0.0.1:3090/health',"));return custom('API_HEALTHY');
  }
  if(args[0]==='exec'&&args.includes('psql')){
   const sql=args.at(-1);if(sql.startsWith('SELECT ')){
    if(sql.includes("json_build_object('enabled',enabled,'next_fire_at',next_fire_at)"))return custom([{enabled:true,next_fire_at:new Date(Date.now()+(state.mode==='near-schedule'?1:60)*60000).toISOString()}]);
    if(sql.includes('json_agg(policy)'))return custom([{enabled:true,allowedUsers:state.mode==='changed-allowlist'?['123456']:['495469022','52399347']}]);
    if(sql.includes('charged_provider_calls'))return custom([{agent_user_id:backend.spec.agentId,status:'settled',count:'7',calls:state.mode==='usage-drift'&&state.plugin?'8':'7',output_tokens:'123',cost_microusd:'1'}]);
    if(sql.includes('jsonb_agg(to_jsonb(t) ORDER BY agent_user_id,channel,actor_ref)'))return custom([...state.participants].map(([actor,allowed])=>({agent_user_id:backend.spec.agentId,channel:'qq',actor_ref:actor,can_invoke:allowed,status:'active'})));
   }
  }
  if(state.mode==='active-work')state.activeTable='agent_runs';else state.activeTable=null;
  state.failDump=state.mode==='backup-failure';
  return originalRun(args,options);
 };
 backend.protectedSnapshot=()=>JSON.stringify(Object.values(state.containers).filter(c=>!Object.values(names).includes(c.Name.slice(1))).sort((a,b)=>a.Id.localeCompare(b.Id)));
 return backend;
}
export async function initializeAuthorizedFixture(root,manifest,legacyBytes){
 assert.equal(sha(legacyBytes),'1dcbf5e2e9202867fec8f76de9f3f63b43585c87b27f1bcbd784cf8c352606b6');
 const backend=createAuthorizedBackend(root,manifest),tool=new Cutover(path.join(root,'seed'),{run:backend.run});await tool.prepare(backend.spec,manifest,{generationOnly:true});
 const original=structuredClone(tool.state);original.files=original.files.filter(row=>[path.join(root,'compose.json'),path.join(root,'signature.fixture'),path.join(root,'scheduler-proof.json')].includes(row.path));assert.equal(original.files.length,3);
 fs.mkdirSync(AUTHORIZED_FIXTURE_ROOT,{recursive:true,mode:0o700});
 for(const name of AUTHORIZED_FIXTURE_RECORDS){const directory=path.join(AUTHORIZED_FIXTURE_ROOT,name);fs.mkdirSync(directory,{mode:0o700});const files=[[CUTOVER_LAUNCHER_FILE,legacyBytes],['state.private.json',Buffer.from(JSON.stringify(original,null,2)+'\n')],['history.fixture',Buffer.from('synthetic retained locked history\n')]];for(const[file,bytes]of files)fs.writeFileSync(path.join(directory,file),bytes,{flag:'wx',mode:0o600});fs.writeFileSync(path.join(directory,'generation-files.sha256.json'),JSON.stringify({files:files.map(([name,bytes])=>({name,sha256:sha(bytes)}))})+'\n',{flag:'wx',mode:0o600});}
 const tools=path.join(AUTHORIZED_FIXTURE_ROOT,'agent-locked-tools-20261123-r1');fs.mkdirSync(tools,{mode:0o700});fs.writeFileSync(path.join(tools,CUTOVER_LAUNCHER_FILE),legacyBytes,{flag:'wx',mode:0o600});
 const stage=path.join(AUTHORIZED_FIXTURE_ROOT,'agent-plugins-stage-20261122-r3');fs.mkdirSync(stage,{mode:0o700});fs.copyFileSync('/legacy-release.json',path.join(stage,'release-manifest.json'));fs.symlinkSync(process.execPath,path.join(stage,'node'));
 return backend;
}
export function lockedFixtureSnapshot(){return AUTHORIZED_FIXTURE_RECORDS.map(name=>{const root=path.join(AUTHORIZED_FIXTURE_ROOT,name);return{name,files:fs.readdirSync(root).sort().map(file=>({file,sha256:sha(fs.readFileSync(path.join(root,file))),mode:fs.statSync(path.join(root,file)).mode&0o777}))};});}
