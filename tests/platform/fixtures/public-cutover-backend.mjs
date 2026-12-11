// Explicit synthetic host responses for the historical cutover controller.
// This backend never starts a process or opens a network/database connection.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PAPER_KEYS} from '../../../scripts/agent-public-cutover.mjs';

const clone=structuredClone,hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const merge=(a,b)=>{const out=clone(a);for(const[k,v]of Object.entries(b))out[k]=v&&typeof v==='object'&&!Array.isArray(v)?merge(out[k]??{},v):clone(v);return out;};
export function createCutoverBackend(root,manifest){
 const files=manifest.files.filter(f=>/^apps\/api\/migrations\/\d{4}_.*\.sql$/.test(f.path)),catalog=files.map(f=>[f.path.split('/').at(-1).slice(0,4),f.sha256]).sort((a,b)=>a[0].localeCompare(b[0]));
 assert.equal(catalog.length,166);assert.equal(hash(catalog.slice(0,163)),'56665e97159bbe06f24c465fad262a235ef3d6f0efbf23e0329dc39094903134');
 const agentId='c98abda1-d115-4e05-9c2e-43f68119386a',source=path.join(root,'compose.json'),secret=path.join(root,'signature.fixture'),proof=path.join(root,'scheduler-proof.json'),project='synthetic-cutover';
 fs.writeFileSync(secret,'a'.repeat(64));
 const off=Object.fromEntries(PAPER_KEYS.map(k=>[k,'false']));
 const identity={AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID:agentId,QQ_ADMIN_AGENT_USER_ID:agentId,AGENT_SECRET_ENCRYPTION_KEY:'synthetic-encryption-reference',AGENT_GITHUB_RESEARCH_TOKEN:'synthetic-provider-reference',DATABASE_URL:'postgres://synthetic_user@db/site',LITERAL_DOLLARS:'synthetic$one$$two'};
 const names={api:'synthetic-api',web:'synthetic-web',worker:'synthetic-worker',scheduler:'synthetic-scheduler',paper:'synthetic-closed-worker','agent-interactions':'synthetic-executor'};
 const apiImage=manifest.images.api.baseImageId,schedulerImage='sha256:'+'d'.repeat(64),base={services:{},networks:{fixture:{name:'synthetic-network'}},volumes:{}};
 for(const role of ['api','web','worker','scheduler','paper']){
  const environment={...off,...(['api','scheduler'].includes(role)?identity:{}),...(role==='worker'?{QQ_ADMIN_AGENT_USER_ID:agentId,QQ_DATABASE_URL:'postgres://synthetic_user@qq-db/qq'}:{})};
  if(['api','worker'].includes(role))environment.QQ_ADMIN_SECRET_FILE='/run/signature';
  base.services[role]={image:role==='api'?apiImage:role==='scheduler'?schedulerImage:'sha256:'+({web:'b',worker:'c',paper:'e'}[role]).repeat(64),environment,command:['node','synthetic-'+role+'.mjs'],networks:{fixture:{aliases:[role]}},volumes:['api','worker'].includes(role)?[{type:'bind',source:secret,target:'/run/signature',read_only:true}]:[],restart:'unless-stopped'};
 }
 fs.writeFileSync(source,JSON.stringify(base));
 fs.writeFileSync(proof,JSON.stringify({result:'PASSED',scope:'original-image',productionImageEligible:true,imageId:schedulerImage,testedSchema:166,realSchedulerCLIActivated:true,schedulerRestartPreservedPlans:true,noApplicationSourceMounts:true}));
 const state={catalog:catalog.slice(0,163),containers:{},plugin:false,failMigration:false,failDump:false,activeTable:null,operations:[],participants:new Map([['123456',false]]),clock:100000000};
 const image=id=>({Id:id,Config:{Env:[],Entrypoint:null,Cmd:null}});
 const container=(service,model)=>{
  const s=model.services[service],name=names[service];return{Id:'fixture-'+service+'-'+state.operations.length,Name:'/'+name,Image:s.image,Config:{Env:Object.entries(s.environment??{}).map(([k,v])=>k+'='+String(v)),Entrypoint:s.entrypoint??null,Cmd:Array.isArray(s.command)&&!s.command.length?null:s.command??null,Labels:{'com.docker.compose.project':project,'com.docker.compose.service':service,'com.docker.compose.project.working_dir':root,'com.docker.compose.project.config_files':source}},Mounts:(s.volumes??[]).map(v=>({Type:v.type,Source:v.source,Destination:v.target,RW:!v.read_only})),HostConfig:{RestartPolicy:{Name:s.restart??'no'}},NetworkSettings:{Networks:Object.fromEntries(Object.entries(s.networks??{}).map(([k,v])=>[model.networks[k].name,{Aliases:v?.aliases??[]}]))},State:{Running:!s.profiles?.includes('paper-disabled'),ExitCode:0,StartedAt:'synthetic-unchanged-start'},RestartCount:0};
 };
 for(const role of Object.keys(base.services))state.containers[names[role]]=container(role,base);
 for(const name of ['synthetic-gateway','synthetic-api-db','synthetic-qq-db'])state.containers[name]={Id:name,Name:'/'+name,Image:'sha256:'+'f'.repeat(64),Config:{Env:[],Entrypoint:null,Cmd:null,Labels:{}},Mounts:name==='synthetic-gateway'?[{Type:'volume',Name:'synthetic-login',Source:'/synthetic/login',Destination:'/data',RW:true}]:[],HostConfig:{RestartPolicy:{Name:'always'}},NetworkSettings:{Networks:{}},State:{Running:true,StartedAt:'synthetic-protected-start'},RestartCount:0};
 const inspect=name=>{const c=state.containers[name]??Object.values(state.containers).find(c=>c.Id===name);assert(c,'unknown fixture container '+name);return c;};
 const run=(args,options={})=>{
  state.operations.push(clone(args));
  if(args[0]==='inspect')return JSON.stringify([inspect(args[1])]);
  if(args[0]==='image'&&args[1]==='inspect')return JSON.stringify([image(args[2])]);
  if(args[0]==='ps')return Object.values(state.containers).filter(c=>c.Config.Labels['com.docker.compose.project']===project).map(c=>c.Id).join('\n');
  if(args[0]==='update'){assert.deepEqual(args.slice(1,2),['--restart=no']);inspect(args[2]).HostConfig.RestartPolicy.Name='no';return '';}
  if(args[0]==='compose'){
   let model=clone(base);for(let i=0;i<args.length;i++)if(args[i]==='-f')model=merge(model,JSON.parse(fs.readFileSync(args[++i])));
   const resolve=v=>typeof v==='string'?v.replace(/\$\{(MOOYU_CUTOVER_API_[A-Za-z0-9_]+)\?existing API environment required\}/g,(_,k)=>{assert(options.env[k]!==undefined,k);return options.env[k];}):Array.isArray(v)?v.map(resolve):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,resolve(x)])):v;
   model=resolve(model);
   if(args.includes('config'))return JSON.stringify(model).replaceAll('$',()=> '$$');
   if(args.includes('stop')){assert.deepEqual(args.slice(-4,-1),['stop','--timeout','45']);inspect(names[args.at(-1)]).State.Running=false;return '';}
   if(args.includes('run')){
    assert(args.includes('--no-deps')&&args.includes('--pull'));
    if(args.at(-1)==='apps/api/src/migrate-cli.mjs'){state.catalog=catalog.slice(0,state.failMigration?164:166);if(state.failMigration)throw Error('SYNTHETIC_MIGRATION_INTERRUPTED');return '';}
    assert.equal(args.at(-1),'apps/api/src/agent-interaction-bootstrap-cli.mjs');state.plugin=true;return '';
   }
   if(args.includes('up')){assert(args.includes('--no-build')&&args.includes('--no-deps')&&args.includes('--pull'));const service=args.at(-1);state.containers[names[service]]=container(service,model);return '';}
   if(args.includes('ps'))return inspect(names[args.at(-1)]).Id;
   throw Error('UNEXPECTED_SYNTHETIC_COMPOSE');
  }
  if(args[0]==='exec'){
   if(args.includes('pg_dump')){if(state.failDump)throw Error('SYNTHETIC_DUMP_FAILED');fs.writeSync(options.stdio[1],Buffer.alloc(8192,1));return '';}
   if(args.includes('pg_restore')){const b=Buffer.alloc(8192);assert.equal(fs.readSync(options.stdio[0],b),8192);return '';}
   assert(args.includes('psql'));const sql=args.at(-1);
   if(sql.startsWith('INSERT INTO agent_channel_participants')){assert(!args.includes('-e'));assert(sql.endsWith('DO NOTHING'));const actor=sql.match(/'qq','(\d+)'/)[1];if(!state.participants.has(actor))state.participants.set(actor,true);return '';}
   assert(sql.startsWith('SELECT ')&&!sql.includes(';'));assert(args.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000'));
   if(sql.includes('to_regclass')){const table=sql.match(/to_regclass\('([^']+)'\)/)[1];return table==='agent_interactions'?String(Number(state.catalog.length===166)):['mooyu_qq.agent_links','mooyu_qq.agent_image_pages'].includes(table)?String(Number(state.plugin)):'1';}
   if(sql.includes('FROM schema_migrations'))return sql.startsWith('SELECT count')?String(state.catalog.length):JSON.stringify(state.catalog);
   if(sql.includes('FROM mooyu_qq.control_settings')&&sql.includes('json_agg(policy)'))return JSON.stringify([{enabled:true,allowedUsers:['123456','987654']}]);
   if(sql.includes('md5('))return 'synthetic-invariant-unchanged';
   if(sql.includes('retainedCompleted'))return JSON.stringify({total:207,retainedCompleted:207});
   if(sql.startsWith('SELECT count(*)'))return state.activeTable&&sql.includes('FROM '+state.activeTable+' ')?'1':'0';
   throw Error('UNEXPECTED_SYNTHETIC_SQL');
  }
  throw Error('UNEXPECTED_SYNTHETIC_HOST_OPERATION');
 };
 const spec={agentId,adoptLegacyQQParticipants:true,allExecutionServicesInventoried:true,roles:['api','web','worker','scheduler','paper'].map(role=>({role,container:names[role],...(role==='scheduler'?{schema166Compatible:true,schema166CompatibilityEvidence:proof}:{})})),gateway:'synthetic-gateway',loginVolume:'synthetic-login',databases:{api:'synthetic-api-db',qq:'synthetic-qq-db'}};
 return{run,state,spec,catalog,names,base,protectedSnapshot:()=>JSON.stringify(['synthetic-gateway','synthetic-api-db','synthetic-qq-db'].map(n=>state.containers[n]))};
}
