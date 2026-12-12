// Disposable Linux host backend. Every container, database, image build and
// systemd response below is synthetic; the fixture has no host Docker socket.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process'),root=process.env.PUBLIC_INDEPENDENT_QQ_FIXTURE;if(!root||process.env.AGENT_PUBLIC_INDEPENDENT_QQ_FIXTURE!=='1')process.exit(91);const [command,...args]=process.argv.slice(2),file=root+'/host.json',s=JSON.parse(fs.readFileSync(file)),save=()=>fs.writeFileSync(file,JSON.stringify(s)),out=v=>console.log(typeof v==='string'?v:JSON.stringify(v)),by=n=>s.containers.find(c=>[c.Name,c.Name.slice(1),c.Id].includes(n));fs.appendFileSync(root+'/commands.jsonl',JSON.stringify({command,args})+'\n');
function model(files){const m=structuredClone(s.model);for(const file of files){const v=JSON.parse(fs.readFileSync(file));for(const [name,service]of Object.entries(v.services??{}))m.services[name]={...m.services[name],...service};}if(s.mode==='environment-drift')m.services.api.environment.KEEP='changed';return m;}
if(command==='du')out('1024\t'+args.at(-1));
else if(command==='systemd-analyze'){assert(args[0]==='verify');for(const file of args.slice(1))assert(fs.readFileSync(file,'utf8').includes('[Unit]'));out('');}
else if(command==='systemctl'){
 const service='mooyu-qq-guardian.service',timer='mooyu-qq-guardian.timer';
 if(args[0]==='show'&&args[1]==='docker.service')out('active');
 else if(args[0]==='daemon-reload')out('');
 else if(args[0]==='start'&&args[1]===service){if(s.mode==='guardian-failure')process.exit(8);fs.writeFileSync(s.stateRoot+'/recovery-state.private.json',JSON.stringify({version:1,manualRequired:false,attempts:[],lastAt:Date.now(),lastOutcome:'healthy-noop'}),{mode:384});out('');}
 else if(args[0]==='enable'&&args.at(-1)===timer){s.timerEnabled=true;save();out('');}
 else if(args[0]==='disable'&&args.at(-1)===timer){s.timerEnabled=false;save();out('');}
 else if(args[0]==='is-enabled'&&args[1]===timer)out(s.timerEnabled?'enabled':'disabled');
 else if(args[0]==='is-active'&&args[1]===timer)out(s.timerEnabled?'active':'inactive');
 else if(args[0]==='show'&&args[1]===service)out(args.includes('ExecMainStatus')?'0':'inactive');
 else throw Error('UNEXPECTED_SYSTEMD_FIXTURE_CALL');
}else if(command!=='docker')throw Error('UNEXPECTED_FIXTURE_COMMAND');
else if(args[0]==='ps')out(s.containers.map(c=>c.Id).join('\n'));
else if(args[0]==='inspect'){const cs=args.slice(1).map(by);assert(cs.every(Boolean));out(cs);}
else if(args[0]==='image'&&args[1]==='inspect'){assert(s.images[args[2]]);out([s.images[args[2]]]);}
else if(args[0]==='tag'){assert(args[1]===s.bases.worker);s.images[args[2]]=structuredClone(s.images[args[1]]);save();out('');}
else if(args[0]==='build'){
 assert(args.includes('--network')&&args[args.indexOf('--network')+1]==='none'&&args.includes('--pull=false'));if(s.mode==='build-failure')process.exit(8);const context=args.at(-1),dockerfile=fs.readFileSync(context+'/Dockerfile','utf8');for(const f of s.patches)assert(dockerfile.includes('COPY --chown=node:node --chmod=0444 '+f+' /app/apps/qq-channel/src/'+f));s.images[s.candidate]=structuredClone(s.images[s.bases.worker]);s.images[s.candidate].Id=s.candidate;s.images[s.candidate].RootFS.Layers.push('synthetic-patch-layer');if(s.mode==='candidate-config-drift')s.images[s.candidate].Config.User='root';s.images[args[args.indexOf('-t')+1]]=s.images[s.candidate];save();out('synthetic build');
}else if(args[0]==='run'){
 assert(args.includes('--read-only')&&args.includes('--network')&&args[args.indexOf('--network')+1]==='none'&&args.includes(s.candidate));out({uid:1000,files:Object.fromEntries(s.patches.map(f=>[f,{sha256:s.workerSources[f],owner:1000,mode:s.mode==='unreadable-patch'?384:292}]))});
}else if(args[0]==='stop'){
 const c=by(args.at(-1));assert(c&&s.roles.filter(r=>r.key!=='web').some(r=>'/'+r.name===c.Name));assert(args.includes('--timeout')&&args[args.indexOf('--timeout')+1]==='-1');c.State.Running=false;save();out(c.Id);
}else if(args[0]==='cp'){
 assert.deepEqual(args.slice(1),['-a','mooyu-qq-napcat-1:/data/.','-']);const r=cp.spawnSync('tar',['-cf','-','-C',root+'/login-fixture','.'],{stdio:['ignore',1,'pipe']});if(r.status!==0)process.exit(8);
}else if(args[0]==='compose'){
 const files=args.flatMap((v,i)=>v==='-f'?[args[i+1]]:[]),m=model(files);
 if(args.includes('config')){for(const service of Object.values(m.services))service.environment=Object.fromEntries(Object.entries(service.environment??{}).map(([k,v])=>[k,String(v).replaceAll('$','$$')]));out(m);}
 else if(args.includes('up')){const service=args.at(-1),r=s.roles.find(r=>r.service===service);assert(r&&args.includes('--no-deps')&&args.includes('--no-build')&&args[args.indexOf('--pull')+1]==='never');if(s.mode==='api-start-failure'&&r.key==='api')process.exit(8);const c=by(r.name);c.Image=m.services[service].image;c.Config.Image=c.Image;c.Config.Labels['com.docker.compose.project.config_files']=files.join(',');c.Id='synthetic-recreated-'+r.key+'-'+(++s.sequence);c.State.Running=true;c.State.Health={Status:'healthy'};c.State.StartedAt=new Date().toISOString();if(s.mode==='preservation-drift'&&r.key==='worker')s.history='changed';save();out('synthetic recreated');}
 else throw Error('UNEXPECTED_COMPOSE_FIXTURE_OPERATION');
}else if(args[0]==='exec'){
 const code=args.at(-1);
 if(args.includes('psql')){
  assert(args.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000')&&code.startsWith('SELECT '));
  if(code.startsWith('SELECT md5('))out(s.history);
  else if(code==='SELECT count(*) FROM schema_migrations')out(s.schemaCount);
  else if(code==='SELECT pg_database_size(current_database())')out('1024');
  else if(code.includes("'nextFire'"))out([{nextFire:s.nextFire,protocol:s.protocol}]);
  else if(code.startsWith('SELECT count(*)'))out(s.mode==='active-work'?'1':'0');
  else if(code.includes("'expectedReplyDelivered'"))out([{id:'synthetic-new-message',status:'delivered',remoteConfirmed:true,expectedReplyDelivered:!!s.replyConfirmed,error:null}]);
  else throw Error('UNEXPECTED_FIXTURE_QUERY');
 }else if(args.includes('pg_dump'))process.stdout.write(Buffer.alloc(8192,41));
 else if(args.includes('pg_restore')){fs.readFileSync(0);if(s.mode==='backup-failure')process.exit(8);out('synthetic archive decoded');}
 else if(code===s.snapshotProbe){const at=s.mode==='frozen-qq-clock'?(s.fixedAt??new Date().toISOString()):new Date().toISOString();s.fixedAt=at;save();out({runtime:{snapshotVersion:2,checkedAt:at,verifiedAt:at,phase:'ready',available:true,loggedIn:true,coreReady:true,accountMatches:true,groupReady:true,connected:true,restartRequired:false},binding:{botId:'3922489710'},groupId:'905757031',paperEnabled:false});}
 else if(code===s.scanProbe)out({result:'ALREADY_LOGGED_IN_QR_GUARD_CONFIRMED',loginPreserved:true});
 else if(code.includes("readFileSync('/usr/local/bin/node')"))out(s.nodeHash);
 else if(code.includes("readFileSync('/app/apps/qq-channel/src/"))out(s.originalWorkerSources);
 else throw Error('UNEXPECTED_FIXTURE_EXEC');
}else throw Error('UNEXPECTED_DOCKER_FIXTURE_OPERATION');
