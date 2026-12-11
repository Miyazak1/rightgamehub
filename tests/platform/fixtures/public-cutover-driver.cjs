// Only used as the synthetic docker executable inside the network-none fixture.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
 assert.equal(process.env.AGENT_PUBLIC_CUTOVER_FIXTURE,'1');assert.equal(fs.readFileSync('/run/public-cutover-fixture','utf8'),'network-none-no-host-data');assert(!fs.existsSync('/var/run/docker.sock'));
 const root=process.env.PUBLIC_CUTOVER_DRIVER_ROOT;assert(root?.startsWith('/tmp/public-cutover-'));
 const {createCutoverBackend}=await import('./public-cutover-backend.mjs'),manifest=JSON.parse(fs.readFileSync('/legacy-release.json')),backend=createCutoverBackend(root,manifest),file=path.join(root,'backend.private.json');
 if(fs.existsSync(file)){const previous=JSON.parse(fs.readFileSync(file));Object.assign(backend.state,previous,{participants:new Map(previous.participants)});}
 const save=()=>fs.writeFileSync(file,JSON.stringify({...backend.state,participants:[...backend.state.participants]}));
 try{const result=backend.run(process.argv.slice(2),{env:process.env,stdio:[0,1,2]});save();process.stdout.write(result??'');}catch(error){save();throw error;}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
