// Read-only baseline collection; no host files, application factories or login APIs are invoked.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const DB_CODE=`
const fs=require('node:fs'),crypto=require('node:crypto'),{createRequire}=require('node:module');
const role=process.argv[1],url=process.env[role==='qq'?'QQ_DATABASE_URL':'DATABASE_URL'];
const {Pool}=createRequire(role==='qq'?'/app/apps/qq-channel/package.json':'/app/apps/api/package.json')('pg');
if(!url)throw Error('DATABASE_REFERENCE_MISSING');
const pool=new Pool({connectionString:url,max:1,connectionTimeoutMillis:5000,application_name:'mooyu-production-baseline-readonly',options:'-c default_transaction_read_only=on -c statement_timeout=6000 -c lock_timeout=1000',...(process.env.DATABASE_SSL==='true'?{ssl:{rejectUnauthorized:true}}:{})});
const report={role,readOnly:true,results:{},errors:[]};
(async()=>{const c=await pool.connect();let sequence=0;const read=async(key,sql,params=[])=>{if(!/^SELECT\\b/.test(sql)||/;|\\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|COPY|CALL|DO|GRANT|REVOKE|SET|RESET)\\b/i.test(sql))throw Error('NON_READONLY_QUERY');const save='probe_'+(++sequence);await c.query('SAVEPOINT '+save);try{const rows=(await c.query(sql,params)).rows;report.results[key]=rows;await c.query('RELEASE SAVEPOINT '+save);return rows;}catch(e){await c.query('ROLLBACK TO SAVEPOINT '+save);report.errors.push({section:key,code:/^[A-Z0-9]{1,12}$/.test(e.code??'')?e.code:'READ_FAILED'});return[];}};
const exists=async t=>(await read('exists:'+t,'SELECT to_regclass($1) IS NOT NULL AS present',[t]))[0]?.present===true;
try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await read('transaction',"SELECT current_setting('transaction_read_only') AS read_only,current_database() AS database");
if(role==='api'){
 if(await exists('schema_migrations'))await read('migrations','SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version');
 for(const[t,col]of[['agent_interactions','state'],['agent_runs','status'],['agent_run_stages','status'],['agent_runtime_outbox','status'],['agent_provider_calls','status'],['agent_budget_reservations','status'],['agent_schedule_fires','status'],['agent_paper_research_executions','status'],['agent_paper_research_queue_items','state']])if(await exists(t))await read('counts:'+t,\`SELECT \${col},count(*)::int AS count FROM \${t} GROUP BY \${col}\`);
 for(const t of['agent_capability_grants','agent_channel_participants','agent_policy_profiles','agent_blog_automation_settings'])if(await exists(t))await read('fingerprint:'+t,\`SELECT count(*)::int AS count,md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) AS fingerprint FROM \${t} t\`);
 if(await exists('agent_capability_grants'))await read('capabilities',"SELECT capability_key,contract_version,status,risk_ceiling,count(*)::int AS count FROM agent_capability_grants GROUP BY capability_key,contract_version,status,risk_ceiling ORDER BY capability_key LIMIT 200");
 if(await exists('agent_schedules'))await read('schedules',"SELECT to_jsonb(t)->>'workflow_key' AS workflow_key,to_jsonb(t)->>'workflow_version' AS workflow_version,to_jsonb(t)->>'enabled' AS enabled,to_jsonb(t)->>'timezone' AS timezone,to_jsonb(t)->>'next_fire_at' AS next_fire_at,md5(((to_jsonb(t)-'updated_at')||jsonb_build_object('config_json',t.config_json-'worker'))::text) AS fingerprint FROM agent_schedules t ORDER BY id LIMIT 100");
 if(await exists('agent_budget_reservations'))await read('budgetUsage','SELECT status,count(*)::int AS count,sum(charged_provider_calls)::text AS provider_calls,sum(charged_input_tokens)::text AS input_tokens,sum(charged_output_tokens)::text AS output_tokens FROM agent_budget_reservations GROUP BY status');
 for(const t of['agent_memory_entries','agent_memory_preference_versions','agent_memory_control_events'])if(await exists(t))await read('counts:'+t,\`SELECT count(*)::int AS count FROM \${t}\`);
 const files=['agent-interaction-config.mjs','agent-interaction-runtime.mjs','agent-interaction-worker-cli.mjs','agent-unified-architecture.mjs','agent-memory-chat-control.mjs','agent-message-envelope.mjs','agent-channel-message-service.mjs','runtime.mjs'];
 report.sourceFiles=files.map(f=>{const p='/app/apps/api/src/'+f;try{return{path:'apps/api/src/'+f,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')};}catch{return{path:'apps/api/src/'+f,missing:true};}});
}else{
 for(const t of['mooyu_qq.settings','mooyu_qq.control_settings'])if(await exists(t))await read('fingerprint:'+t,\`SELECT count(*)::int AS count,md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) AS fingerprint FROM \${t} t\`);
 for(const t of['mooyu_qq.messages','mooyu_qq.agent_links','mooyu_qq.agent_deliveries','mooyu_qq.events'])if(await exists(t))await read('counts:'+t,\`SELECT count(*)::int AS count FROM \${t}\`);
 if(await exists('mooyu_qq.messages'))await read('messageStates','SELECT status,count(*)::int AS count FROM mooyu_qq.messages GROUP BY status');
 if(await exists('mooyu_qq.agent_links'))await read('pendingLinks','SELECT count(*)::int AS count FROM mooyu_qq.agent_links WHERE task_id IS NOT NULL AND NOT task_settled');
}
await c.query('ROLLBACK');console.log(JSON.stringify(report));}finally{c.release();await pool.end();}})().catch(()=>{console.log(JSON.stringify({role,readOnly:true,error:'DATABASE_READ_FAILED'}));process.exitCode=1;});
`;
const PAPERS=['PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED','PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED'];
const FLAGS=['AGENT_INTERACTIONS_ENABLED','AGENT_UNIFIED_ARCHITECTURE_MODE','AGENT_UNIFIED_ARCHITECTURE_ENABLED','QQ_ADMIN_ENABLED','QQ_AGENT_INTERACTIONS_ENABLED','QQ_AGENT_CONTEXT_ENABLED','AGENT_BLOG_PUBLIC_SCHEDULE_ENABLED','AGENT_PLUGINS_DISABLED'];
const OLD=['agent-cutover-files-20261122-r1','agent-cutover-files-post-paper-20261122-r1','agent-cutover-files-post-paper-20261123-r2'];
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
function command(args,{timeout=20000}={}){const r=spawnSync('docker',args,{encoding:'utf8',timeout,windowsHide:true,maxBuffer:12*1024*1024});if(r.status!==0)throw Error('READ_COMMAND_FAILED');return r.stdout;}
function summarize(c){const e=Object.fromEntries(c.Config.Env.map(s=>{const i=s.indexOf('=');return[s.slice(0,i),s.slice(i+1)];})),l=c.Config.Labels??{};return{name:c.Name.replace(/^\//,''),id:c.Id,image:c.Image,project:l['com.docker.compose.project'],service:l['com.docker.compose.service'],running:c.State.Running,startedAt:c.State.StartedAt,health:c.State.Health?.Status??null,flags:Object.fromEntries(FLAGS.filter(k=>e[k]!=null).map(k=>[k,e[k]])),paperFlags:Object.fromEntries(PAPERS.map(k=>[k,e[k]??null])),environmentSha256:hash(JSON.stringify([...c.Config.Env].sort())),composeFiles:(l['com.docker.compose.project.config_files']??'').split(',').filter(Boolean),mounts:(c.Mounts??[]).map(m=>({type:m.Type,source:m.Source,destination:m.Destination,rw:m.RW}))};}
function fileSummary(file){try{const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.size>2*1024*1024)return{path:file,readFailed:true};const data=fs.readFileSync(file),result={path:file,sha256:hash(data),bytes:s.size,mode:s.mode&511};if(path.basename(file)==='state.private.json')result.executionLocked=JSON.parse(data).executionLocked;return result;}catch{return{path:file,readFailed:true};}}
function collect({run=command,backupRoot='/www/backup/gamehub'}={}){
 const names=run(['ps','-a','--format','{{.Names}}']).trim().split(/\r?\n/).filter(Boolean),selected=names.filter(n=>/^(gamehub-production-|mooyu-qq-|mooyu-desktop-)/.test(n)),containers=selected.map(n=>JSON.parse(run(['inspect',n]))[0]);
 const report={schemaVersion:'agent-production-baseline-readonly-v1',at:new Date().toISOString(),readOnly:true,crossDatabaseAtomic:false,containers:containers.map(summarize),otherContainerNames:names.filter(n=>!selected.includes(n)),errors:[]};
 const files=new Set();for(const c of containers)for(const key of['com.docker.compose.project.config_files','com.docker.compose.project.environment_file'])for(const f of(c.Config.Labels?.[key]??'').split(','))if(f.startsWith('/'))files.add(f);
 report.configurationFiles=[...files].sort().map(fileSummary);report.oldLocks=OLD.map(name=>{const dir=path.join(backupRoot,name);try{return{directory:name,files:fs.readdirSync(dir).sort().slice(0,100).map(n=>fileSummary(path.join(dir,n)))};}catch{return{directory:name,missing:true};}});
 for(const[role,name]of[['api','gamehub-production-api-1'],['qq','mooyu-qq-worker-1']]){
  if(containers.filter(c=>c.Name.replace(/^\//,'')===name&&c.State.Running).length!==1){report.errors.push({section:role,code:'EXPECTED_RUNNING_CONTAINER_NOT_FOUND'});continue;}
  try{report[role+'Database']=JSON.parse(run(['exec',name,'node','-e',DB_CODE,role],{timeout:80000}));}catch{report.errors.push({section:role,code:'DATABASE_READ_FAILED'});}
 }
 Object.assign(report,{servicesRestarted:false,oldTasksRetried:false,configurationWritten:false,qqLoginOrQRRequested:false,rawMessagesOrCredentialsPrinted:false});return report;
}
module.exports={DB_CODE,summarize,fileSummary,collect};
if(require.main===module){try{console.log(JSON.stringify(collect()));}catch{console.log(JSON.stringify({result:'BASELINE_READ_FAILED',readOnly:true,servicesRestarted:false,oldTasksRetried:false}));process.exitCode=1;}}
