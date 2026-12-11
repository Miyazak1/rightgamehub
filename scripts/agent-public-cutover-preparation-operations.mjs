// Preserved operational methods; this mixin performs nothing on import.
import {off,fail,hash,fileHash,read,write,env,uuid,image,identifier,database,fs,path,crypto,spawnSync,composeArgs,fingerprint,SCHEDULE_INVARIANT_SQL,PAPER_KEYS,OUTBOX_WINDOW_SQL,WINDOW_QUERIES,EXECUTION_SERVICE_RE,assessOutboxWindow,legacyQQParticipantStatements,decodeComposeConfig} from './agent-public-cutover-context.mjs';
export const cutoverPreparationOperations = Base => class extends Base {
async prepare(spec,manifest,{generationOnly=false}={}){
  if(fs.existsSync(this.record))fail('NEW_PRIVATE_RECORD_REQUIRED');
  if(!uuid(spec.agentId)||manifest.paperEnabled!==false||!['api','web','worker'].every(k=>image(manifest.images?.[k]?.id))||!image(manifest.rollbackImages?.api?.id))fail('SPEC_OR_MANIFEST_INVALID');
  if(!generationOnly&&spec.adoptLegacyQQParticipants!==true)fail('LEGACY_QQ_CHANNEL_ADOPTION_REVIEW_REQUIRED');
  if(!generationOnly&&spec.allExecutionServicesInventoried!==true)fail('EXECUTION_INVENTORY_REVIEW_REQUIRED');
  this.processEnv={...process.env,...spec.composeEnvironment};
  if(Object.keys(spec.composeEnvironment??{}).some(k=>!['AGENT_DOWNLOADS_DIR','DESKTOP_DOWNLOADS_DIR'].includes(k)))fail('UNEXPECTED_COMPOSE_ENVIRONMENT');
  const roles=[];
  for(const item of spec.roles){const c=this.inspect(item.container),compose=composeArgs(c),role={...item,compose,image:c.Image,running:c.State.Running,originalFingerprint:fingerprint(c),expectedFingerprint:fingerprint(c),expectedRunning:c.State.Running};if(!image(c.Image))fail('IMMUTABLE_IMAGE_REQUIRED');const m=this.model(role),s=m.services[compose.service],ci=JSON.parse(this.run(['image','inspect',s.image]))[0];if(ci.Id!==c.Image)fail('COMPOSE_IMAGE_DRIFT');const expected={...env(ci),...Object.fromEntries(Object.entries(s.environment??{}).map(([k,v])=>[k,String(v)]))};if(hash(Object.entries(expected).sort())!==hash(Object.entries(env(c)).sort()))fail('COMPOSE_ENVIRONMENT_DRIFT');
   if(c.Mounts.some(v=>['/app/apps/api/src','/app/apps/api/migrations','/app/apps/qq-channel/src','/app/apps/api/node_modules','/app/apps/qq-channel/node_modules','/app/node_modules','/app/packages','/srv/gamehub','/srv/gamehub/index.html','/srv/gamehub/assets'].some(p=>p===v.Destination||p.startsWith(v.Destination+'/'))))fail('CODE_MASKING_MOUNT');
   for(const mount of c.Mounts){const v=s.volumes?.find(v=>v.target===mount.Destination);const source=v?.type==='volume'?(m.volumes?.[v.source]?.name??v.source):v?.source;if(!v||source!==(mount.Type==='volume'?mount.Name:mount.Source)||Boolean(v.read_only)===mount.RW)fail('COMPOSE_MOUNT_DRIFT');}
   if(!['api','web','worker','scheduler','paper'].includes(item.role))fail('UNKNOWN_ROLE');
   if(item.role==='scheduler'){
    if(item.schema166Compatible!==true)fail('SCHEDULER_IMAGE_COMPATIBILITY_REVIEW_REQUIRED');
    if(!item.schema166CompatibilityEvidence||!fs.statSync(item.schema166CompatibilityEvidence,{throwIfNoEntry:false})?.isFile())fail('SCHEDULER_IMAGE_ACCEPTANCE_EVIDENCE_REQUIRED');
    const proof=read(item.schema166CompatibilityEvidence);
    if(proof.result!=='PASSED'||proof.scope!=='original-image'||proof.productionImageEligible!==true||proof.imageId!==c.Image||proof.testedSchema!==166||proof.realSchedulerCLIActivated!==true||proof.schedulerRestartPreservedPlans!==true||proof.noApplicationSourceMounts!==true)fail('SCHEDULER_ORIGINAL_IMAGE_ACCEPTANCE_REQUIRED');
   }
   roles.push(role);
  }
  for(const r of ['api','web','worker'])if(roles.filter(x=>x.role===r).length!==1)fail('REQUIRED_ROLE_MISSING');
  if(!roles.find(r=>r.role==='api').running||!roles.find(r=>r.role==='worker').running)fail('ACTIVE_API_AND_WORKER_REQUIRED');
  const api=roles.find(r=>r.role==='api'),worker=roles.find(r=>r.role==='worker'),ac=this.inspect(api.container),wc=this.inspect(worker.container),ae=env(ac),we=env(wc);
  if(api.image!==manifest.images.api.baseImageId)fail('UNKNOWN_API_ROLLBACK_BASE');
  if(ae.AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID!==spec.agentId||ae.QQ_ADMIN_AGENT_USER_ID!==spec.agentId||we.QQ_ADMIN_AGENT_USER_ID!==spec.agentId||!ae.AGENT_SECRET_ENCRYPTION_KEY||!ae.AGENT_GITHUB_RESEARCH_TOKEN)fail('EXISTING_AGENT_OR_SECRETS_MISMATCH');
  if(we.AGENT_SECRET_ENCRYPTION_KEY||we.AGENT_GITHUB_RESEARCH_TOKEN)fail('QQ_MUST_NOT_HOLD_PROVIDER_SECRETS');
  const secretSource=c=>{const target=env(c).QQ_ADMIN_SECRET_FILE;return c.Mounts.find(m=>m.Type==='bind'&&m.Destination===target&&m.RW===false)?.Source;};
  const secret=secretSource(ac);if(!secret||secret!==secretSource(wc)||!/^[a-f0-9]{64}$/i.test(fs.readFileSync(secret,'utf8').trim()))fail('SHARED_SECRET_REFERENCE_MISMATCH');
  for(const r of roles.filter(r=>r.role==='scheduler')){const e=env(this.inspect(r.container));if(e.AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID!==spec.agentId||e.AGENT_SECRET_ENCRYPTION_KEY!==ae.AGENT_SECRET_ENCRYPTION_KEY||e.AGENT_GITHUB_RESEARCH_TOKEN!==ae.AGENT_GITHUB_RESEARCH_TOKEN)fail('SCHEDULER_IDENTITY_OR_KEY_MISMATCH');}
  const gateway=this.inspect(spec.gateway),login=gateway.Mounts.find(m=>m.Destination==='/data');if(login?.Type!=='volume'||login.Name!==spec.loginVolume||!gateway.State.Running)fail('ORIGINAL_LOGIN_VOLUME_REQUIRED');
  const dbs={api:database(ac,spec.databases.api,'DATABASE_URL'),qq:database(wc,spec.databases.qq,'QQ_DATABASE_URL')};
  // Refuse omitted Agent/QQ execution roles. Other product workers remain untouched.
  this.state={version:1,phase:'prepared',createdAt:this.now(),agentId:spec.agentId,composeEnvironment:spec.composeEnvironment,roles,gateway:{container:spec.gateway,fingerprint:fingerprint(gateway),startedAt:gateway.State.StartedAt,loginVolume:spec.loginVolume},databases:dbs,protectedDatabases:[...new Set(Object.values(dbs).map(d=>d.container))].map(container=>{const c=this.inspect(container);return{container,fingerprint:fingerprint(c),startedAt:c.State.StartedAt};}),manifest:{images:manifest.images,rollbackImages:manifest.rollbackImages},migrationCatalog:manifest.files.filter(f=>/^apps\/api\/migrations\/\d{4}_.*\.sql$/.test(f.path)).map(f=>[f.path.split('/').at(-1).slice(0,4),f.sha256]).sort((a,b)=>a[0]<b[0]?-1:1),backups:[],files:[],executor:null,paperClosed:false,adoptLegacyQQParticipants:true};
  if(generationOnly){this.state.executionLocked=true;this.state.adoptLegacyQQParticipants=spec.adoptLegacyQQParticipants===true;this.state.executionInventoryReviewed=spec.allExecutionServicesInventoried===true;}
  if(this.state.migrationCatalog.length!==166||hash(this.state.migrationCatalog.slice(0,163))!=='56665e97159bbe06f24c465fad262a235ef3d6f0efbf23e0329dc39094903134')fail('RELEASE_MIGRATION_MANIFEST_INVALID');
  const projectIds=this.run(['ps','-aq','--filter','label=com.docker.compose.project='+api.compose.project]).split(/\s+/).filter(Boolean);
  for(const id of projectIds){const c=this.inspect(id),name=c.Name.replace(/^\//,''),cmd=[...(c.Config.Entrypoint??[]),...(c.Config.Cmd??[])].join(' ');if(EXECUTION_SERVICE_RE.test(cmd)&&!roles.some(r=>r.container===name))fail('UNLISTED_AGENT_EXECUTION_SERVICE');}
  for(const r of roles.filter(r=>r.role!=='paper'))if(PAPER_KEYS.some(k=>env(this.inspect(r.container))[k]==='true'))fail('PAPER_FLAG_ENABLED_OUTSIDE_PAPER_ROLE');
  for(const id of [manifest.images.api.id,manifest.images.worker.id,manifest.images.web.id,manifest.rollbackImages.api.id])if(JSON.parse(this.run(['image','inspect',id]))[0].Id!==id)fail('PINNED_IMAGE_UNAVAILABLE');
  const migrations=this.jsonSQL(dbs.api,"SELECT json_agg(json_build_array(version,checksum_sha256) ORDER BY version) FROM schema_migrations");
  if(migrations?.length!==163||hash(migrations)!=='56665e97159bbe06f24c465fad262a235ef3d6f0efbf23e0329dc39094903134')fail('LEGACY_MIGRATION_CHECKSUM_MISMATCH');
  fs.mkdirSync(path.dirname(this.record),{recursive:true,mode:0o700});fs.mkdirSync(this.record,{mode:0o700});
  const model=this.model(api),source=model.services[api.compose.service];
  const shared={...off,AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:spec.agentId,AGENT_BLOG_PUBLIC_RUNTIME_ENABLED:'true',AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID:spec.agentId,QQ_ADMIN_ENABLED:'true',QQ_ADMIN_AGENT_USER_ID:spec.agentId};
  this.state.inheritEnvKeys=Object.keys(source.environment??{});if(this.state.inheritEnvKeys.some(k=>!identifier(k)))fail('INVALID_ENVIRONMENT_KEY');const inherited=Object.fromEntries(this.state.inheritEnvKeys.map(k=>[k,'${MOOYU_CUTOVER_API_'+k+'?existing API environment required}']));
  const executor={...source,image:manifest.images.api.id,environment:{...inherited,...shared},command:['node','apps/api/src/agent-interaction-worker-cli.mjs'],ports:[],depends_on:{},profiles:[],healthcheck:{disable:true},networks:Object.fromEntries(Object.keys(source.networks??{}).map(n=>[n,{aliases:['agent-interactions']}]))};delete executor.container_name;delete executor.entrypoint;delete executor.labels;
  write(path.join(this.record,'executor.private.json'),{services:{'agent-interactions':executor},volumes:model.volumes??{},networks:model.networks??{}});
  write(path.join(this.record,'target-api.json'),{services:{[api.compose.service]:{image:manifest.images.api.id,environment:shared}}});
  write(path.join(this.record,'target-qq.json'),{services:{[worker.compose.service]:{image:manifest.images.worker.id,environment:{...off,QQ_AGENT_INTERACTIONS_ENABLED:'true',QQ_AGENT_API_URL:spec.apiURL??'http://api:3090',QQ_ADMIN_ENABLED:'true',QQ_ADMIN_AGENT_USER_ID:spec.agentId}}}});
  for(const r of roles){write(path.join(this.record,'original-'+r.role+'.json'),{services:{[r.compose.service]:{image:r.role==='api'?manifest.rollbackImages.api.id:r.image,...(r.role==='scheduler'?{environment:off}:{})}}});if(r.role==='paper')write(path.join(this.record,'paper-'+roles.indexOf(r)+'.json'),{services:{[r.compose.service]:{image:r.image,restart:'no',profiles:['paper-disabled'],environment:off,entrypoint:['node','-e','process.exit(0)'],command:[]}}});}
  write(path.join(this.record,'original-api-163.json'),{services:{[api.compose.service]:{image:api.image,environment:off}}});
  const web=roles.find(r=>r.role==='web');write(path.join(this.record,'target-web.json'),{services:{[web.compose.service]:{image:manifest.images.web.id}}});
  this.state.invariants=this.invariants();
  for(const f of new Set([...roles.flatMap(r=>r.compose.files),...roles.filter(r=>r.role==='scheduler').map(r=>r.schema166CompatibilityEvidence),secret,...roles.flatMap(r=>this.inspect(r.container).Mounts.filter(m=>m.Type==='bind'&&fs.statSync(m.Source).isFile()).map(m=>m.Source))]))this.state.files.push({path:f,sha256:fileHash(f)});
  const toolFile=this.persistTools();
  for(const command of ['check','backup','upgrade','rollback','close-paper','complete-migration','abort-before-migration']){const quoted=v=>"'"+v.replaceAll("'","'\\''")+"'";fs.writeFileSync(path.join(this.record,command+'.sh'),'#!/usr/bin/env bash\nset -euo pipefail\numask 077\nexec '+quoted(process.execPath)+' '+quoted(toolFile)+' '+command+' '+quoted(this.record)+' "$@"\n',{mode:generationOnly?0o600:0o700});}
  for(const f of fs.readdirSync(this.record).filter(n=>n.endsWith('.json')))this.state.files.push({path:path.join(this.record,f),sha256:fileHash(path.join(this.record,f))});
  this.save();return{prepared:!generationOnly,filesGenerated:true,executionLocked:generationOnly,paperClosed:false,productionChanged:false};
 }
};
