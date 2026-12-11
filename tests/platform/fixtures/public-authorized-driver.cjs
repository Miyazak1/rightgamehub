const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 assert.equal(process.env.AGENT_PUBLIC_AUTHORIZED_FIXTURE,'1');assert.equal(fs.readFileSync('/run/public-authorized-fixture','utf8'),'network-none-no-host-data');assert(!fs.existsSync('/var/run/docker.sock'));
 const root=process.env.PUBLIC_AUTHORIZED_DRIVER_ROOT;assert(root?.startsWith('/tmp/public-authorized-'));
 const {createAuthorizedBackend}=await import('./public-authorized-backend.mjs'),backend=createAuthorizedBackend(root,JSON.parse(fs.readFileSync('/legacy-release.json'))),file=path.join(root,'backend.private.json');
 if(fs.existsSync(file)){const saved=JSON.parse(fs.readFileSync(file));Object.assign(backend.state,saved,{participants:new Map(saved.participants)});}
 const save=()=>fs.writeFileSync(file,JSON.stringify({...backend.state,participants:[...backend.state.participants]}));
 try{const value=backend.run(process.argv.slice(2),{env:process.env,stdio:[0,1,2]});save();process.stdout.write(value??'');}catch(error){save();throw error;}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
