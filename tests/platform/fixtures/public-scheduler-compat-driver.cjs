const fs=require('fs'),root=process.env.PUBLIC_SCHEDULER_COMPAT_FIXTURE;
if(!root||process.env.AGENT_PUBLIC_SCHEDULER_COMPAT_FIXTURE!=='1')process.exit(91);
const a=process.argv.slice(2),file=root+'/docker.json',s=JSON.parse(fs.readFileSync(file)),service='gamehub-production-agent-blog-public-scheduler-1',by=id=>s.containers.find(c=>[c.Id,c.Name,c.Name.slice(1)].includes(id)),save=()=>fs.writeFileSync(file,JSON.stringify(s)),out=v=>console.log(typeof v==='string'?v:JSON.stringify(v));fs.appendFileSync(root+'/commands.jsonl',JSON.stringify(a)+'\n');
if(a[0]==='ps')out(s.containers.map(c=>c.Id).join('\n'));
else if(a[0]==='inspect'){const rows=a.slice(1).map(by);if(rows.some(c=>!c))process.exit(92);out(rows);}
else if(a[0]==='image'&&a[1]==='inspect'){if(!s.images[a[2]])process.exit(93);out([s.images[a[2]]]);}
else if(a[0]==='stop'&&a.at(-1)===service){by(service).State.Running=false;save();out('synthetic scheduler stopped');}
else if(a[0]==='compose'&&a.includes('up')){
 if(a.at(-1)!=='agent-blog-public-scheduler'||!a.includes('--no-deps')||!a.includes('--no-build')||!a.includes('never'))process.exit(94);if(s.mode==='up-failure')process.exit(8);const files=a.flatMap((v,i)=>v==='-f'?[a[i+1]]:[]),last=JSON.parse(fs.readFileSync(files.at(-1))),image=last.services['agent-blog-public-scheduler'].image,c=by(service);c.Id='scheduler-recreated-'+(++s.sequence);c.Image=image;c.Config.Image=image;c.Config.Labels['com.docker.compose.project.config_files']=files.join(',');c.State.Running=true;c.State.StartedAt=new Date().toISOString();s.worker={instanceId:'fixture-worker-'+s.sequence,state:'idle',interactionProtocolVersion:image===s.target?1:null,heartbeatAt:new Date().toISOString()};save();out('synthetic scheduler recreated');
}
else if(a[0]==='exec'&&a.includes('psql')){
 const sql=a.at(-1);if(!a.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000')||!sql.startsWith('SELECT '))process.exit(95);
 if(sql.includes('to_regclass(')){const table=sql.match(/to_regclass\('([^']+)'\)/)?.[1];if(!s.publicWindowTables.includes(table))process.exit(96);out(table===s.missingLedger?'0':'1');}
 else if(sql==='SELECT count(*) FROM schema_migrations')out(String(s.schemaCount));
 else if(sql.includes('json_agg(rows)')){if(s.mode==='invalid-plan-json')out('{}');else out([s.plan]);}
 else if(sql.includes("json_build_object('worker'")){const w=structuredClone(s.worker);if(s.mode==='stale-heartbeat')w.heartbeatAt='2020-01-01T00:00:00Z';out([{worker:w}]);}
 else if(sql.startsWith('SELECT count(*)'))out(s.mode==='active-work'?'1':'0');
 else if(sql.startsWith('SELECT md5('))out('retained-fixture-fingerprint');
 else process.exit(97);
}else process.exit(98);
