// Host double for a disposable network-none Linux acceptance container only.
const fs=require('fs'),path=require('path'),{spawnSync}=require('child_process'),root=process.env.PUBLIC_NATIVE_MODE_REPAIR_FIXTURE;
if(!root||process.env.AGENT_PUBLIC_NATIVE_MODE_REPAIR_FIXTURE!=='1')process.exit(91);
const args=process.argv.slice(2),file=root+'/docker.json',s=JSON.parse(fs.readFileSync(file)),name='mooyu-qq-napcat-1',by=n=>s.containers.find(c=>[c.Id,c.Name,c.Name.slice(1)].includes(n)),out=v=>console.log(typeof v==='string'?v:JSON.stringify(v)),save=()=>fs.writeFileSync(file,JSON.stringify(s));
fs.appendFileSync(root+'/commands.jsonl',JSON.stringify(args)+'\n');
if(args[0]==='ps')out(s.containers.map(c=>c.Id).join('\n'));
else if(args[0]==='inspect'){const c=args.slice(1).map(by);if(c.some(v=>!v))process.exit(2);out(c);}
else if(args[0]==='volume'&&args[1]==='inspect')out([{Name:s.volume,Mountpoint:s.login}]);
else if(args[0]==='image'&&args[1]==='inspect'&&args[2]===s.image.Id)out([s.image]);
else if(args[0]==='stop'&&args.at(-1)===name){by(name).State.Running=false;save();out('stopped synthetic gateway');}
else if(args[0]==='top'&&args[1]===name)out('COMMAND\nnode\nnode');
else if(args[0]==='cp'&&args[1]==='-a'&&args[2]===name+':/data/.'&&args[3]==='-'){
 if(s.mode==='cold-archive-failure'&&!by(name).State.Running)process.stdout.write('not a tar archive');
 else{const r=spawnSync('tar',['-cf','-','-C',s.login,'.'],{stdio:['ignore','inherit','inherit']});process.exitCode=r.status??1;}
}
else if(args[0]==='compose'){
 const files=args.flatMap((v,i)=>v==='-f'?[args[i+1]]:[]),service=structuredClone(s.service);
 for(const p of files){const overlay=JSON.parse(fs.readFileSync(p));const update=overlay.services?.napcat;if(update){if(update.environment)service.environment={...service.environment,...update.environment};for(const [k,v]of Object.entries(update))if(k!=='environment')service[k]=v;}}
 if(args.includes('config'))out({services:{napcat:service},volumes:{history:{name:s.volume}},networks:{default:{name:'private_fixture'}}});
 else if(args.includes('up')){
  if(args.at(-1)!=='napcat'||!args.includes('--no-deps')||!args.includes('--no-build')||!args.includes('never'))process.exit(92);
  const c=by(name);c.Id='mode-recreated-'+(++s.sequence);c.Config.Env=['NAPCAT_DISABLE_MULTI_PROCESS='+service.environment.NAPCAT_DISABLE_MULTI_PROCESS];c.Config.Hostname=service.hostname;c.Config.Labels['com.docker.compose.project.config_files']=files.join(',');c.State.Running=true;c.State.StartedAt=new Date().toISOString();save();out('synthetic gateway recreated');
 }else process.exit(93);
}
else if(args[0]==='exec'){
 const code=args.at(-1);
 if(args.includes('psql')){if(!args.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000')||!code.startsWith('SELECT '))process.exit(94);if(code.startsWith('SELECT md5('))out(s.history);else if(code.startsWith('SELECT count(*)'))out(s.mode==='active-work'?'1':'0');else process.exit(95);}
 else if(code.includes('let conflict=false'))out({conflict:s.mode==='dotenv-conflict'});
 else if(code==='console.log(require("os").hostname());')out(by(name).Config.Hostname);
 else if(args[1]==='mooyu-qq-worker-1'&&code.includes('/QQLogin/CheckLoginStatus'))out({readFailed:false,loggedIn:true,coreReady:true,coreOnline:true,expectedAccount:true,phase:'ready',qrAvailable:false,restartCallbackUninitialized:false});
 else process.exit(96);
}else process.exit(97);
