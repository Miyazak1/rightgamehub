// Generates review files only. It never runs stop/up/migrate/bootstrap/login.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import{spawnSync}from'node:child_process';import{pathToFileURL}from'node:url';
import{PublicEntryReviewReader as Cutover,composeArgs,fingerprint,PAPER_KEYS,WINDOW_QUERIES,SCHEDULE_INVARIANT_SQL,ENTRY_REVIEW_SOURCE_FILES}from'./agent-public-entry-review-reader.mjs';
import{ENTRY_OUTBOX_SQL,assessEntryOutbox}from'./agent-production-entry-window.mjs';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex'),quote=x=>"'"+x.replaceAll("'","'\\''")+"'";
const env=c=>Object.fromEntries(c.Config.Env.map(x=>{const i=x.indexOf('=');return[x.slice(0,i),x.slice(i+1)];}));
const DOWNLOAD_BINDINGS=[['AGENT_DOWNLOADS_DIR','/srv/agent-downloads'],['DESKTOP_DOWNLOADS_DIR','/srv/desktop-downloads']];
export function resolveComposeEnvironment(web,{verifyDirectory=source=>fs.statSync(source).isDirectory()}={}){
 const values={};
 for(const[key,destination]of DOWNLOAD_BINDINGS){
  const matches=(web.Mounts??[]).filter(m=>m.Destination===destination);
  if(matches.length!==1||matches[0].Type!=='bind'||matches[0].RW!==false)throw Error('ENTRY_DOWNLOAD_MOUNT_REVIEW_REQUIRED');
  const source=matches[0].Source;
  if(typeof source!=='string'||!path.posix.isAbsolute(source)||/[\r\n\0]/.test(source)||!verifyDirectory(source))throw Error('ENTRY_DOWNLOAD_SOURCE_REVIEW_REQUIRED');
  values[key]=source;
 }
 return values;
}
export function composeProcessEnvironment(composeEnvironment,apiEnvironment,inherited=process.env){
 const values={...Object.fromEntries(Object.entries(inherited).filter(([key])=>!key.startsWith('MOOYU_CUTOVER_API_'))),...composeEnvironment};
 for(const[k,v]of Object.entries(apiEnvironment)){
  if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||typeof v!=='string'||v.includes('\0'))throw Error('ENTRY_API_COMPOSE_BINDING_INVALID');
  values['MOOYU_CUTOVER_API_'+k]=v;
 }
 return values;
}
export function composeModel(tool,compose,composeEnvironment,apiEnvironment={}){
 return JSON.parse(tool.run([...compose.args,'config','--format','json'],{cwd:compose.directory,env:composeProcessEnvironment(composeEnvironment,apiEnvironment)}));
}
function readDocker(args,options={}){
 const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:16000000,...options});
 if(r.status!==0){
  const error=Error('ENTRY_READ_COMMAND_FAILED');
  error.operation=args[0]==='compose'?'compose-config':args[0]==='exec'?'readonly-sql':args[0];
  error.missingVariableNames=[...new Set([...(r.stderr??'').matchAll(/required variable ([A-Za-z_][A-Za-z0-9_]*)/g)].map(m=>m[1]))].slice(0,30);
  throw error;
 }
 return r.stdout?.trim()??'';
}
function composeExports(values){
 if(Object.entries(values).some(([k,v])=>!DOWNLOAD_BINDINGS.some(([key])=>key===k)||typeof v!=='string'||!path.posix.isAbsolute(v)||/[\r\n\0]/.test(v)))throw Error('ENTRY_COMPOSE_ENVIRONMENT_INVALID');
 return Object.entries(values).sort().map(([k,v])=>'export '+k+'='+quote(v)+'\n').join('');
}
export function assertEntryPermissionCompatibility(manifest){
 const p=manifest.acceptance?.productionPermissions;
 if(manifest.entryAuthority!=='existing-domain-entry-v1'||manifest.automaticGrants!==false
  ||p?.result!=='AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED'||p.existingGrantCount!==9||p.tools!==8||p.automaticGrants!==false)throw Error('ENTRY_PERMISSION_COMPATIBILITY_PROOF_REQUIRED');
}
export function assertSharedRelease(manifest){
 assertEntryPermissionCompatibility(manifest);
 if(manifest.features?.sharedConversations!==true||manifest.acceptance?.sharedLive?.result!=='AGENT_SHARED_CONVERSATIONS_REAL_LOCAL_ACCEPTED'||![168,169].includes(manifest.migrations?.length))throw Error('ENTRY_SHARED_RELEASE_PROOF_REQUIRED');
 if(manifest.features?.crossMemberQuotes!==true||manifest.acceptance?.crossMemberQuotes?.result!=='AGENT_CROSS_MEMBER_QUOTES_AND_STABILITY_LOCAL_ACCEPTED'||manifest.acceptance.crossMemberQuotes.requiredVersion!==1)throw Error('ENTRY_SHARED_QUOTE_RELEASE_PROOF_REQUIRED');
 if(manifest.migrations.length===169&&(manifest.features?.banterPackaged!==true||manifest.features?.banterDefaultEnabled!==false||manifest.acceptance?.banter?.result!=='D5_LOCAL_SINGLE_MEMBER_ACCEPTED'||manifest.acceptance?.fullApp?.result!=='FULL_APP_REAL_API_MANAGEMENT_ACCEPTED'||manifest.acceptance?.banter?.realMultiMemberTested!==false))throw Error('ENTRY_D5_DISABLED_CANDIDATE_PROOF_REQUIRED');
}
export function entryOverlay(role,service,image,mode,retainedEnvironment={}){
 if(!['api','executor','qq','web'].includes(role)||!['unified','guarded-compat'].includes(mode)||!/^sha256:[a-f0-9]{64}$/.test(image))throw Error('ENTRY_OVERLAY_INVALID');
 const changes=['api','executor'].includes(role)?{AGENT_UNIFIED_ARCHITECTURE_MODE:mode,AGENT_SHARED_SESSIONS_ENABLED:String(mode==='unified'),AGENT_CONVERSATION_SUMMARY_ENABLED:String(mode==='unified'),AGENT_BANTER_ENABLED:'false',...Object.fromEntries(PAPER_KEYS.map(k=>[k,'false']))}:role==='qq'?{QQ_AGENT_CONTEXT_ENABLED:'true',QQ_AGENT_SHARED_QUOTES_ENABLED:String(mode==='unified'),QQ_AGENT_BANTER_ENABLED:'false'}:{};
 return{services:{[service]:{image,...(Object.keys(retainedEnvironment).length||Object.keys(changes).length?{environment:{...retainedEnvironment,...changes}}:{})}}};
}
export function releaseCommands(roles,record,tool,node=process.execPath,composeEnvironment={}){
 const command=(r,tail,overlay='target')=>[node,tool,'compose',record,r.role,overlay,...tail].map(quote).join(' ');
 const check=[node,tool,'check',record].map(quote).join(' '),byRole=n=>roles.find(r=>r.role===n);
 const header='#!/usr/bin/env bash\nset -euo pipefail\numask 077\n'+composeExports(composeEnvironment)+check+'\n';
 const stop=['qq','executor','api'].map(n=>command(byRole(n),['stop','--timeout','60',byRole(n).compose.service]));
 const migrate=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','scripts/migrate-agent-shared-only.mjs']);
 const bootstrap=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','apps/api/src/agent-interaction-bootstrap-cli.mjs']);
 const up=overlay=>['api','executor','qq','web'].map(n=>command(byRole(n),['up','-d','--no-build','--no-deps','--pull','never',byRole(n).compose.service],overlay));
 const compatBootstrap=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','apps/api/src/agent-interaction-bootstrap-cli.mjs'],'compat');
 const backup=['bash',path.join(record,'backup.review-only.sh')].map(quote).join(' ');
 const compatibility=header+stop.join('\n')+'\n'+backup+'\n'+check+'\n'+compatBootstrap+'\n'+up('compat').join('\n')+'\n'+check+'\n';
 return{upgrade:header+stop.join('\n')+'\n'+backup+'\n'+check+'\n'+migrate+'\n'+bootstrap+'\n'+up('target').join('\n')+'\n'+check+'\n',compatibility:compatibility.replaceAll(quote('check'),quote('check-compat'))};
}
export function planEntryRelease(releaseDir,specFile,record,{run}={}){
 if(fs.existsSync(record))throw Error('ENTRY_NEW_PRIVATE_RECORD_REQUIRED');
 const manifest=JSON.parse(fs.readFileSync(path.join(releaseDir,'release-manifest.json'))),spec=JSON.parse(fs.readFileSync(specFile));
 if(manifest.schemaVersion!=='agent-production-entry-release-v1'||!['unified','guarded-compat'].includes(spec.mode)||!/^[-a-f0-9]{36}$/.test(spec.agentId)||Object.keys(spec.roles??{}).sort().join(',')!=='api,executor,qq,web'||!Array.isArray(spec.protected)||!spec.protected.length)throw Error('ENTRY_SPEC_REVIEW_REQUIRED');
 assertSharedRelease(manifest);
 const tool=new Cutover(record,{run:run??readDocker}),roles=[],composeEnvironment=resolveComposeEnvironment(tool.inspect(spec.roles.web)),apiComposeEnvironment=env(tool.inspect(spec.roles.api));
 for(const [role,container]of Object.entries(spec.roles)){
  const c=tool.inspect(container),compose=composeArgs(c),e=env(c),model=composeModel(tool,compose,composeEnvironment,apiComposeEnvironment),service=model.services[compose.service];
  if(!c.State.Running||!service)throw Error('ENTRY_RUNNING_COMPOSE_ROLE_REQUIRED');
  if(c.Mounts.some(m=>['/app/apps/api','/app/apps/qq-channel','/app/packages','/srv/gamehub'].some(p=>p.startsWith(m.Destination)||m.Destination.startsWith(p))))throw Error('ENTRY_CODE_MASKING_MOUNT');
  const image=JSON.parse(tool.run(['image','inspect',service.image]))[0];
  const expected={...env(image),...Object.fromEntries(Object.entries(service.environment??{}).map(([k,v])=>[k,String(v)]))};
  if(image.Id!==c.Image||JSON.stringify(Object.entries(expected).sort())!==JSON.stringify(Object.entries(e).sort()))throw Error('ENTRY_COMPOSE_DRIFT');
  if(e.AGENT_UNIFIED_ARCHITECTURE_ENABLED!==undefined)throw Error('ENTRY_REMOVE_OBSOLETE_FLAG_REQUIRED');
  if(['api','executor','qq'].includes(role)){
   if(e.AGENT_INTERACTIONS_AGENT_USER_ID&&e.AGENT_INTERACTIONS_AGENT_USER_ID!==spec.agentId||e.QQ_ADMIN_AGENT_USER_ID&&e.QQ_ADMIN_AGENT_USER_ID!==spec.agentId)throw Error('ENTRY_AGENT_IDENTITY_MISMATCH');
   if(PAPER_KEYS.some(k=>e[k]!=null&&e[k]!=='false'))throw Error('ENTRY_PAPER_MUST_REMAIN_CLOSED');
  }
  const targetImage=manifest.images[role==='executor'?'api':role].id,targetDefaults=env(JSON.parse(tool.run(['image','inspect',targetImage]))[0]);
  const alternatives=['unified','guarded-compat'].map(mode=>{const copy=structuredClone(c),overlay=entryOverlay(role,compose.service,targetImage,mode,e).services[compose.service];copy.Image=overlay.image;copy.Config.Env=Object.entries({...targetDefaults,...overlay.environment}).map(([k,v])=>k+'='+v);return fingerprint(copy);});
  roles.push({role,container,compose,environment:e,fingerprint:fingerprint(c),alternatives,image:c.Image,id:c.Id,startedAt:c.State.StartedAt,command:c.Config.Cmd});
 }
 const protectedRoles=spec.protected.map(container=>{if(Object.values(spec.roles).includes(container))throw Error('ENTRY_PROTECTED_SCOPE_OVERLAP');const c=tool.inspect(container);if(/paper/i.test(container)&&c.State.Running)throw Error('ENTRY_PAPER_CONTAINER_RUNNING');return{container,id:c.Id,startedAt:c.State.StartedAt,running:c.State.Running,fingerprint:fingerprint(c)};});
 if(Object.keys(spec.databases??{}).sort().join(',')!=='api,qq'||!Object.values(spec.databases).every(d=>d&&['container','user','database'].every(k=>typeof d[k]==='string'&&d[k].length>0&&!/[\r\n\0]/.test(d[k]))&&spec.protected.includes(d.container)))throw Error('ENTRY_PROTECTED_DATABASE_REQUIRED');
 const api=env(tool.inspect(spec.roles.api)),executor=env(tool.inspect(spec.roles.executor)),qq=env(tool.inspect(spec.roles.qq));
 if(api.AGENT_INTERACTIONS_ENABLED!=='true'||executor.AGENT_INTERACTIONS_ENABLED!=='true'||!api.AGENT_SECRET_ENCRYPTION_KEY||api.AGENT_SECRET_ENCRYPTION_KEY!==executor.AGENT_SECRET_ENCRYPTION_KEY||qq.AGENT_SECRET_ENCRYPTION_KEY)throw Error('ENTRY_ORIGINAL_KEY_OR_EXECUTOR_MISMATCH');
 const secretSource=container=>{const c=tool.inspect(container),target=env(c).QQ_ADMIN_SECRET_FILE;if(!target?.startsWith('/'))throw Error('ENTRY_SHARED_SECRET_MOUNT_REQUIRED');const m=c.Mounts.filter(m=>m.Type==='bind'&&!m.RW&&(target===m.Destination||target.startsWith(m.Destination+'/'))).sort((a,b)=>b.Destination.length-a.Destination.length)[0];if(!m)throw Error('ENTRY_SHARED_SECRET_MOUNT_REQUIRED');return fs.realpathSync(path.join(m.Source,target.slice(m.Destination.length)));};
 const secret=secretSource(spec.roles.api);if(secret!==secretSource(spec.roles.qq)||api.QQ_ADMIN_ENABLED!=='true'||qq.QQ_AGENT_INTERACTIONS_ENABLED!=='true')throw Error('ENTRY_SIGNED_QQ_CONFIGURATION_MISMATCH');
 const sourceFileHashes=Object.fromEntries([...new Set(roles.flatMap(r=>r.compose.files).concat(secret))].map(file=>[file,sha(fs.readFileSync(file))]));
 if(!roles.find(r=>r.role==='executor').command?.includes('apps/api/src/agent-interaction-worker-cli.mjs'))throw Error('ENTRY_TARGETED_EXECUTOR_REQUIRED');
 const migrations=tool.jsonSQL(spec.databases.api,'SELECT json_agg(json_build_array(version,checksum_sha256) ORDER BY version) FROM schema_migrations');
 if(![166,167,168,169].includes(migrations?.length)||migrations.length>manifest.migrations.length||JSON.stringify(migrations)!==JSON.stringify(manifest.migrations.slice(0,migrations.length)))throw Error('ENTRY_SCHEMA_BASELINE_REVIEW_REQUIRED');
 const counts={};for(const[db,table,where,optional]of WINDOW_QUERIES){if(!tool.exists(spec.databases[db],table)){if(!optional)throw Error('ENTRY_REQUIRED_LEDGER_MISSING');continue;}counts[table]=table==='agent_runtime_outbox'?assessEntryOutbox(tool.jsonSQL(spec.databases.api,ENTRY_OUTBOX_SQL)).blocking:Number(tool.sql(spec.databases[db],`SELECT count(*) FROM ${table} t WHERE ${where}`));}
 const guards={};for(const table of['agent_capability_grants','agent_channel_participants','agent_policy_profiles','agent_blog_automation_settings','agent_budget_reservations','agent_provider_calls'])if(tool.exists(spec.databases.api,table))guards[table]=tool.sql(spec.databases.api,`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`);
 const qqGuards={};for(const table of['mooyu_qq.settings','mooyu_qq.control_settings']){if(!tool.exists(spec.databases.qq,table))throw Error('ENTRY_QQ_POLICY_LEDGER_REQUIRED');qqGuards[table]=tool.sql(spec.databases.qq,`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`);}
 guards.schedules=tool.sql(spec.databases.api,SCHEDULE_INVARIANT_SQL);
 if(!Array.isArray(spec.oldLockFiles)||!spec.oldLockFiles.length)throw Error('ENTRY_OLD_LOCK_INVENTORY_REQUIRED');
 const locks=spec.oldLockFiles.map(file=>({file,sha256:sha(fs.readFileSync(file))}));
 const manifestPath=path.join(releaseDir,'release-manifest.json');
 const hostTool=path.join(import.meta.dirname,'agent-shared-entry-release-plan.mjs');
 const hostToolHashes=Object.fromEntries(['agent-shared-entry-release-plan.mjs',...ENTRY_REVIEW_SOURCE_FILES].map(name=>{const file=path.join(import.meta.dirname,name);return[file,sha(fs.readFileSync(file))];}));
 const state={schemaVersion:'agent-entry-review-record-v1',composeContextVersion:2,spec,roles,protectedRoles,guards,qqGuards,counts,locks,sourceFileHashes,composeEnvironment,hostToolHashes,manifestPath,manifestSha256:sha(fs.readFileSync(manifestPath)),createdAt:new Date().toISOString()};
 fs.mkdirSync(record,{recursive:true,mode:0o700});fs.writeFileSync(path.join(record,'state.private.json'),JSON.stringify(state,null,2),{mode:0o600});
 for(const r of roles){for(const prefix of['target','compat'])fs.writeFileSync(path.join(record,prefix+'-'+r.role+'.json'),JSON.stringify(entryOverlay(r.role,r.compose.service,manifest.images[r.role==='executor'?'api':r.role].id,prefix==='compat'?'guarded-compat':spec.mode,r.environment),null,2),{mode:0o600});for(const file of r.compose.files){const target=path.join(record,sha(file)+'.compose.private');fs.copyFileSync(file,target);fs.chmodSync(target,0o600);}}
 const commands=releaseCommands(roles,record,hostTool,process.execPath,composeEnvironment);
 for(const [name,text]of Object.entries(commands))fs.writeFileSync(path.join(record,name+'.review-only.sh'),text,{mode:0o600});
 const backups=Object.entries(spec.databases).map(([key,d])=>['docker','exec',d.container,'pg_dump','-U',d.user,'-d',d.database,'--format=custom'].map(quote).join(' ')+' > "$backup_dir/'+key+'.dump"');
 const window=[process.execPath,hostTool,'window',record].map(quote).join(' ');
 fs.writeFileSync(path.join(record,'backup.review-only.sh'),'#!/usr/bin/env bash\nset -euo pipefail\numask 077\n'+composeExports(composeEnvironment)+window+'\nbackup_dir=$(mktemp -d '+quote(path.join(record,'backup-XXXXXXXX'))+')\n'+backups.join('\n')+'\n(cd "$backup_dir" && sha256sum api.dump qq.dump > BACKUP-SHA256SUMS)\n'+window+'\n'+[process.execPath,hostTool,'pin-backup',record].map(quote).join(' ')+' "$backup_dir"\n',{mode:0o600});
 return{result:'ENTRY_COMMANDS_PREPARED_FOR_REVIEW',record,counts,windowClear:Object.values(counts).every(n=>n===0),composeEnvironmentPreserved:true,apiComposeBindingsPreserved:true,composeContextVersion:2,hostToolsPinned:true,commandsExecuted:false,permissionsModified:false,onlineChanged:false};
}
function verifyRecordFiles(s){
 if(s.composeContextVersion!==2)throw Error('ENTRY_COMPOSE_CONTEXT_VERSION_REQUIRED');
 if(!s.hostToolHashes||Object.keys(s.hostToolHashes).length!==1+ENTRY_REVIEW_SOURCE_FILES.length)throw Error('ENTRY_HOST_TOOL_PROOF_REQUIRED');
 for(const[file,expected]of Object.entries(s.hostToolHashes))if(sha(fs.readFileSync(file))!==expected)throw Error('ENTRY_HOST_TOOL_CHANGED');
 if(sha(fs.readFileSync(s.manifestPath))!==s.manifestSha256)throw Error('ENTRY_RELEASE_MANIFEST_CHANGED');
 for(const[file,expected]of Object.entries(s.sourceFileHashes))if(sha(fs.readFileSync(file))!==expected)throw Error('ENTRY_ORIGINAL_COMPOSE_OR_SECRET_CHANGED');
 for(const lock of s.locks)if(sha(fs.readFileSync(lock.file))!==lock.sha256)throw Error('ENTRY_OLD_LOCK_CHANGED');
}
export function verifyBackupDirectory(record,s,directory,{verifyChecksums=true}={}){
 const dir=path.resolve(directory),parent=fs.realpathSync(record);
 if(path.dirname(dir)!==parent||!/^backup-[A-Za-z0-9]{8}$/.test(path.basename(dir))||fs.realpathSync(dir)!==dir||!fs.lstatSync(dir).isDirectory())throw Error('ENTRY_BACKUP_DIRECTORY_REQUIRED');
 const checksumFile=path.join(dir,'BACKUP-SHA256SUMS'),checksumStat=fs.lstatSync(checksumFile);
 if(!checksumStat.isFile()||checksumStat.isSymbolicLink()||checksumStat.size>512)throw Error('ENTRY_BACKUP_CHECKSUM_FORMAT');
 const entries=fs.readFileSync(checksumFile,'utf8').trim().split('\n').map(line=>line.match(/^([a-f0-9]{64})  (api|qq)\.dump$/));
 if(entries.length!==2||entries.some(x=>!x)||new Set(entries.map(x=>x[2])).size!==2)throw Error('ENTRY_BACKUP_CHECKSUM_FORMAT');
 const files={};for(const entry of entries){const file=entry[2]+'.dump',st=fs.lstatSync(path.join(dir,file));if(!st.isFile()||st.isSymbolicLink()||!st.size||!Number.isFinite(Date.parse(s.createdAt))||st.mtimeMs<Date.parse(s.createdAt)||Date.now()-st.mtimeMs>1800000||st.mtimeMs>Date.now()+5000)throw Error('ENTRY_FRESH_BACKUP_REQUIRED');files[file]={sha256:entry[1],bytes:st.size};}
 if(verifyChecksums){const r=spawnSync('sha256sum',['--check','--status','BACKUP-SHA256SUMS'],{cwd:dir,encoding:'utf8',timeout:180000});if(r.status!==0)throw Error('ENTRY_BACKUP_CHECKSUM_MISMATCH');}
 return{directory:dir,files};
}
export function pinBackup(record,directory){
 const s=JSON.parse(fs.readFileSync(path.join(record,'state.private.json')));verifyRecordFiles(s);
 const proof={...verifyBackupDirectory(record,s,directory),createdAt:new Date().toISOString()},file=path.join(record,'backup-current.private.json'),temp=file+'.'+crypto.randomUUID()+'.tmp';
 fs.writeFileSync(temp,JSON.stringify(proof,null,2)+'\n',{mode:0o600,flag:'wx'});fs.renameSync(temp,file);
 return{result:'ENTRY_FRESH_VERSIONED_BACKUP_PINNED',directory:proof.directory,oldBackupsRetained:true,servicesRestarted:false,tasksRetried:false};
}
export function composeInvocation(s,role,prefix,tail,inherited=process.env){
 const r=s.roles.find(r=>r.role===role),api=s.roles.find(r=>r.role==='api');
 if(!['api','executor','qq','web'].includes(role)||!r||!api||!['target','compat'].includes(prefix)||!Array.isArray(tail)||tail.some(v=>typeof v!=='string'))throw Error('ENTRY_COMPOSE_INVOCATION_INVALID');
 const service=r.compose.service,allowed=[['up','-d','--no-build','--no-deps','--pull','never',service]];
 if(['qq','executor','api'].includes(role))allowed.push(['stop','--timeout','60',service]);
 if(role==='api'){
  allowed.push(['run','--rm','--no-deps','--pull','never',service,'node','apps/api/src/agent-interaction-bootstrap-cli.mjs']);
  if(prefix==='target')allowed.push(['run','--rm','--no-deps','--pull','never',service,'node','scripts/migrate-agent-shared-only.mjs']);
 }
 if(!allowed.some(a=>JSON.stringify(a)===JSON.stringify(tail)))throw Error('ENTRY_COMPOSE_ACTION_NOT_REVIEWED');
 return{args:[...r.compose.args,'-f',path.join(s.recordDirectory,prefix+'-'+role+'.json'),...tail],options:{cwd:r.compose.directory,env:composeProcessEnvironment(s.composeEnvironment,api.environment,inherited)}};
}
export function runReviewedCompose(record,role,prefix,tail,{run}={}){
 const s=JSON.parse(fs.readFileSync(path.join(record,'state.private.json')));verifyRecordFiles(s);
 const invocation=composeInvocation({...s,recordDirectory:record},role,prefix,tail);
 const tool=new Cutover(record,{run:run??readDocker});
 if(JSON.stringify(resolveComposeEnvironment(tool.inspect(s.spec.roles.web)))!==JSON.stringify(s.composeEnvironment))throw Error('ENTRY_DOWNLOAD_SOURCE_CHANGED');
 const r=s.roles.find(r=>r.role===role);if(!r)throw Error('ENTRY_COMPOSE_INVOCATION_INVALID');
 const manifest=JSON.parse(fs.readFileSync(s.manifestPath));assertSharedRelease(manifest);
 const expected=entryOverlay(role,r.compose.service,manifest.images[role==='executor'?'api':role].id,prefix==='compat'?'guarded-compat':s.spec.mode,r.environment);
 if(JSON.stringify(JSON.parse(fs.readFileSync(path.join(record,prefix+'-'+role+'.json'))))!==JSON.stringify(expected))throw Error('ENTRY_REVIEWED_OVERLAY_CHANGED');
 return tool.run(invocation.args,invocation.options);
}
export function check(record,{backupRequired=true,compatibility=false,run}={}){
 const s=JSON.parse(fs.readFileSync(path.join(record,'state.private.json'))),tool=new Cutover(record,{run});
 verifyRecordFiles(s);
 if(JSON.stringify(resolveComposeEnvironment(tool.inspect(s.spec.roles.web)))!==JSON.stringify(s.composeEnvironment))throw Error('ENTRY_DOWNLOAD_SOURCE_CHANGED');
 if(sha(fs.readFileSync(s.manifestPath))!==s.manifestSha256)throw Error('ENTRY_RELEASE_MANIFEST_CHANGED');
 const manifest=JSON.parse(fs.readFileSync(s.manifestPath));assertSharedRelease(manifest);
 const migrations=tool.jsonSQL(s.spec.databases.api,'SELECT json_agg(json_build_array(version,checksum_sha256) ORDER BY version) FROM schema_migrations');if(![166,167,168,169].includes(migrations?.length)||migrations.length>manifest.migrations.length||JSON.stringify(migrations)!==JSON.stringify(manifest.migrations.slice(0,migrations.length)))throw Error('ENTRY_SCHEMA_BASELINE_REVIEW_REQUIRED');
 for(const[file,expected]of Object.entries(s.sourceFileHashes))if(sha(fs.readFileSync(file))!==expected)throw Error('ENTRY_ORIGINAL_COMPOSE_OR_SECRET_CHANGED');
 for(const r of s.roles)for(const prefix of['target','compat'])if(JSON.stringify(JSON.parse(fs.readFileSync(path.join(record,prefix+'-'+r.role+'.json'))))!==JSON.stringify(entryOverlay(r.role,r.compose.service,manifest.images[r.role==='executor'?'api':r.role].id,prefix==='compat'?'guarded-compat':s.spec.mode,r.environment)))throw Error('ENTRY_REVIEWED_OVERLAY_CHANGED');
 for(const p of s.protectedRoles){const c=tool.inspect(p.container);if(c.Id!==p.id||c.State.StartedAt!==p.startedAt||c.State.Running!==p.running||fingerprint(c)!==p.fingerprint)throw Error('ENTRY_PROTECTED_SERVICE_CHANGED');}
 for(const r of s.roles)if(![r.fingerprint,...r.alternatives].includes(fingerprint(tool.inspect(r.container))))throw Error('ENTRY_SOURCE_CONTAINER_CHANGED');
 for(const lock of s.locks)if(sha(fs.readFileSync(lock.file))!==lock.sha256)throw Error('ENTRY_OLD_LOCK_CHANGED');
 for(const[table,expected]of Object.entries(s.guards)){const actual=tool.sql(s.spec.databases.api,table==='schedules'?SCHEDULE_INVARIANT_SQL:`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`);if(actual!==expected)throw Error('ENTRY_PERMISSION_BUDGET_OR_SCHEDULE_CHANGED');}
 for(const[table,expected]of Object.entries(s.qqGuards))if(tool.sql(s.spec.databases.qq,`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`)!==expected)throw Error('ENTRY_QQ_PERMISSION_OR_BUDGET_CHANGED');
 for(const[db,table,where,optional]of WINDOW_QUERIES){if(!tool.exists(s.spec.databases[db],table)){if(!optional)throw Error('ENTRY_REQUIRED_LEDGER_MISSING');continue;}const n=table==='agent_runtime_outbox'?assessEntryOutbox(tool.jsonSQL(s.spec.databases.api,ENTRY_OUTBOX_SQL)).blocking:Number(tool.sql(s.spec.databases[db],`SELECT count(*) FROM ${table} t WHERE ${where}`));if(n!==0)throw Error('ENTRY_ACTIVE_OR_UNCERTAIN_WORK');}
 if(s.spec.mode==='unified'&&!compatibility)assertEntryPermissionCompatibility(manifest);
 if(backupRequired){const pinned=JSON.parse(fs.readFileSync(path.join(record,'backup-current.private.json'))),actual=verifyBackupDirectory(record,s,pinned.directory);if(JSON.stringify(actual.files)!==JSON.stringify(pinned.files))throw Error('ENTRY_PINNED_BACKUP_CHANGED');}
 console.log(JSON.stringify({result:'ENTRY_RELEASE_WINDOW_CLEAR',backupChecked:backupRequired,servicesRestarted:false,tasksRetried:false}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const[command,...args]=process.argv.slice(2);
 try{if(command==='plan'&&args.length===3)console.log(JSON.stringify(planEntryRelease(...args)));else if(command==='pin-backup'&&args.length===2)console.log(JSON.stringify(pinBackup(...args)));else if(command==='compose'&&args.length>=4){const result=runReviewedCompose(args[0],args[1],args[2],args.slice(3));if(result)process.stdout.write(result+'\n');}else if(['check','check-compat','window'].includes(command)&&args.length===1)check(args[0],{backupRequired:command!=='window',compatibility:command==='check-compat'});else throw Error('ENTRY_PLAN_ARGUMENTS_REQUIRED');}catch(error){console.error(JSON.stringify({code:/^ENTRY_[A-Z_]+$/.test(error.message)?error.message:'ENTRY_READONLY_PLAN_FAILED',operation:error.operation??null,missingVariableNames:error.missingVariableNames??[],servicesRestarted:command==='compose'?null:false,executionMayHaveStarted:command==='compose',tasksRetried:false}));process.exitCode=1;}
}
