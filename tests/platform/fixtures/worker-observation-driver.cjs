// Backend double used only inside a disposable network-none Linux fixture.
const fs=require('fs'),crypto=require('crypto'),path=require('path'),root=process.env.PUBLIC_WORKER_OBSERVATION_FIXTURE;
if(!root||process.env.AGENT_PUBLIC_WORKER_OBSERVATION_FIXTURE!=='1')process.exit(91);
const args=process.argv.slice(2),file=root+'/docker.json',s=JSON.parse(fs.readFileSync(file)),W='mooyu-qq-worker-1',by=n=>s.containers.find(c=>[c.Id,c.Name,c.Name.slice(1)].includes(n)),save=()=>fs.writeFileSync(file,JSON.stringify(s)),out=v=>console.log(typeof v==='string'?v:JSON.stringify(v));
fs.appendFileSync(root+'/commands.jsonl',JSON.stringify(args)+'\n');
const model=image=>({services:{worker:{image,environment:{EXTRA:'fixture$$value'},volumes:[{type:'volume',source:'history',target:'/data'}],networks:{default:null},restart:'no'}},volumes:{history:{name:'worker_history_fixture'}},networks:{default:{name:'private_fixture'}}});
if(args[0]==='ps')out(s.containers.map(c=>c.Id).join('\n'));
else if(args[0]==='inspect'){const list=args.slice(1).map(by);if(list.some(c=>!c))process.exit(2);out(list);}
else if(args[0]==='image'&&args[1]==='inspect'){if(!s.images[args[2]])process.exit(2);out([s.images[args[2]]]);}
else if(args[0]==='tag'){s.images[args[2]]=s.images[args[1]];save();}
else if(args[0]==='build'){
 const content=fs.readFileSync(path.join(args.at(-1),'napcat-control.mjs'));if(crypto.createHash('sha256').update(content).digest('hex')!==s.patchHash)process.exit(3);
 const next={...s.images[s.base],Id:s.target,RootFS:{Layers:[...s.images[s.base].RootFS.Layers,'new-layer']}};s.images[s.target]=next;s.images[args[args.indexOf('-t')+1]]=next;save();out('synthetic build');
}
else if(args[0]==='run'){const code=args.at(-1),image=args.find(v=>s.images[v]);if(code.includes('Object.fromEntries'))out({...s.oldSources,...(image===s.target?{'napcat-control.mjs':s.patchHash}:{})});else if(code.includes('s.mode&511'))out({uid:1000,owner:1000,mode:292});else process.exit(92);}
else if(args[0]==='stop'&&args.at(-1)===W){const w=by(W);w.State.Running=false;save();out(w.Id);}
else if(args[0]==='compose'){
 const files=args.flatMap((v,i)=>v==='-f'?[args[i+1]]:[]),last=JSON.parse(fs.readFileSync(files.at(-1))),image=last.services.worker.image;
 if(args.includes('config'))out(model(image));
 else if(args.includes('up')){if(args.at(-1)!=='worker')process.exit(93);const w=by(W);w.Image=image;w.Config.Image=image;w.Config.Labels['com.docker.compose.project.config_files']=files.join(',');w.Id='worker-recreated-'+(++s.sequence);w.State.Running=true;w.State.StartedAt=new Date().toISOString();if(s.mode==='history-drift')s.history='changed';save();out('synthetic worker recreated');}
 else process.exit(94);
}
else if(args[0]==='exec'){
 const sql=args.at(-1),code=args.at(-1);
 if(args.includes('psql')){
  if(!args.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000')||!sql.startsWith('SELECT '))process.exit(95);
  if(sql.startsWith('SELECT md5('))out(s.history);
  else if(sql==='SELECT count(*) FROM schema_migrations')out(String(s.schemaCount));
  else if(sql.includes('pg_database_size'))out('8192');
  else if(sql.includes("'nextFire'"))out([{nextFire:new Date(Date.now()+7200000).toISOString(),protocol:'1'}]);
  else if(sql.includes('replyDelivered'))out([{id:'fixture-new-message',state:'delivered',replyDelivered:true}]);
  else if(sql.startsWith('SELECT count(*)'))out(s.mode==='active-work'?'1':'0');else process.exit(96);
 }else if(args.includes('pg_dump'))process.stdout.write(Buffer.alloc(8192,41));
 else if(args.includes('pg_restore')){fs.readFileSync(0);if(s.mode==='backup-failure'&&args.includes('--file=/dev/null'))process.exit(8);out('synthetic archive decoded');}
 else if(code===s.snapshotProbe){const at=new Date(Date.now()-1).toISOString();out({runtime:{snapshotVersion:2,checkedAt:at,verifiedAt:at,available:true,loggedIn:true,coreReady:true,accountMatches:true,groupReady:true,connected:true,restartRequired:false},binding:{botId:'12345678'},groupId:'905757031',paperEnabled:false});}
 else if(code.includes('Object.fromEntries'))out(s.oldSources);
 else if(code.includes('/usr/local/bin/node'))out(s.nodeHash);else process.exit(97);
}else process.exit(98);
