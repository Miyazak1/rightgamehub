import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {gatewayComparable,assertGatewayUlimits} from './agent-public-native-gateway-contract.mjs';
const out=process.argv[2];if(!out||!path.resolve(out).toLowerCase().startsWith('e:\\codexdata\\build\\right\\agent-server-preflight\\')||fs.existsSync(out))throw Error('NEW_BUILD_PATH_REQUIRED');fs.mkdirSync(out,{recursive:true});
if(fs.statfsSync(out).bavail*fs.statfsSync(out).bsize<5*1024**3)throw Error('E_DISK_RESERVE_REQUIRED');
const id=crypto.randomBytes(8).toString('hex'),project='napcat-mode-compose-'+id,label='mooyu.napcat.mode-compose',image='sha256:43ac6c60b8f89723f746e8a92ce91abd5017e627ce1ddfe4238355d3a30b772c';
const run=args=>{const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:32*1024**2});if(r.status!==0){fs.writeFileSync(path.join(out,'synthetic-error.txt'),(r.stderr??'').slice(0,2000));fs.writeFileSync(path.join(out,'command-error.json'),JSON.stringify({operation:args[0],status:r.status,code:r.error?.code??null,signal:r.signal??null}));throw Error('LOCAL_DOCKER_'+args[0]+'_FAILED');}return r.stdout.trim();};
const inspect=n=>JSON.parse(run(['inspect',n]))[0],command=['node','-e','process.on("SIGTERM",()=>process.exit(0));setInterval(()=>{},1000)'];
const inventory=()=>{const ids=run(['ps','-aq']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(run(['inspect',...ids])).map(c=>({id:c.Id,image:c.Image,running:c.State.Running,paused:c.State.Paused,startedAt:c.State.StartedAt,restarts:c.RestartCount})).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory();assert.equal(JSON.parse(run(['image','inspect',image]))[0].Id,image);
const service={image,entrypoint:[],command,environment:{NAPCAT_DISABLE_MULTI_PROCESS:'1'},network_mode:'none',mem_limit:'96m',pids_limit:32,read_only:true,tmpfs:['/tmp:rw,nosuid,size=16m'],cap_drop:['ALL'],security_opt:['no-new-privileges:true'],init:true,ulimits:{core:0},labels:{[label]:id},restart:'no'};
fs.writeFileSync(path.join(out,'base.json'),JSON.stringify({services:{napcat:{...service,volumes:['history:/data']},protected:service},volumes:{history:{labels:{[label]:id}}}}));
for(const [mode,flag]of [['apply','0'],['rollback','1']])fs.writeFileSync(path.join(out,mode+'.json'),JSON.stringify({services:{napcat:{environment:{NAPCAT_DISABLE_MULTI_PROCESS:flag}}}}));
const base=['compose','--project-directory',out,'-p',project,'-f',path.join(out,'base.json')];let proof;
try{
 run([...base,'up','-d','--no-build','--pull','never']);const original=inspect(project+'-napcat-1'),other=inspect(project+'-protected-1');
 const canonical=JSON.parse(run([...base,'config','--format','json']));assertGatewayUlimits(original,canonical.services.napcat);const serializedCore=canonical.services.napcat.ulimits.core;
 for(const [mode,flag]of [['apply','0'],['rollback','1']])fs.writeFileSync(path.join(out,mode+'.json'),JSON.stringify({services:{napcat:{image,hostname:original.Config.Hostname,environment:{NAPCAT_DISABLE_MULTI_PROCESS:flag}}}}));
 run(['exec',project+'-napcat-1','node','-e','require("fs").writeFileSync("/data/history","preserved",{mode:0o444});']);
 for(const mode of ['apply','rollback']){
  run(['stop','--timeout','30',project+'-napcat-1']);const args=[...base,...(mode==='rollback'?['-f',path.join(out,'apply.json')]:[]),'-f',path.join(out,mode+'.json')];run([...args,'up','-d','--no-deps','--no-build','--pull','never','napcat']);
  const c=inspect(project+'-napcat-1');assert.deepEqual(gatewayComparable(c,'1'),gatewayComparable(original,'1'));assert.equal(c.Image,image);assert.equal(c.Config.Hostname,original.Config.Hostname);assertGatewayUlimits(c,JSON.parse(run([...args,'config','--format','json'])).services.napcat);
  assert.equal(run(['exec',project+'-napcat-1','node','-e','process.stdout.write(require("fs").readFileSync("/data/history"));']),'preserved');
  const p=inspect(project+'-protected-1');assert.equal(p.Id,other.Id);assert.equal(p.State.StartedAt,other.State.StartedAt);
 }
 proof={result:'PASSED',realComposeModeSwitchAndRollback:true,canonicalUlimitsVerified:true,serializedCore,imageUnchanged:true,hostnamePreserved:true,historyPreserved:true,otherContainerNotRestarted:true,productionChanged:false,nativeLoginTested:false};
}finally{
 for(const c of run(['ps','-aq','--filter','label='+label+'='+id]).split(/\s+/).filter(Boolean)){assert.equal(inspect(c).Config.Labels[label],id);run(['rm','-f',c]);}
 for(const type of ['volume','network'])for(const n of run([type,'ls','--filter','label='+label+'='+id,'--format','{{.Name}}']).split(/\s+/).filter(Boolean)){assert.equal(JSON.parse(run([type,'inspect',n]))[0].Labels[label],id);run([type,'rm',n]);}
}
assert.deepEqual(inventory(),before);
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({...proof,testResourcesRemoved:true,existingContainerInventoryUnchanged:true,nativeQQImageUsed:false},null,2)+'\n');console.log(JSON.stringify(proof));
