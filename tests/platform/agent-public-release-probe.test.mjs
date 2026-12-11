import test from 'node:test';import assert from 'node:assert/strict';
import {createPublicReleaseProbes,assertPublicReleaseInventory} from '../../scripts/agent-public-release-probe.mjs';
import {digest,containerReceipt} from '../../scripts/agent-public-release-common.mjs';
const image='sha256:'+digest('probe-image'),id=digest('owned-probe');
function mock({output='1000\n1000\n1000 2000',changedOwner=false}={}){
 const calls=[];let owner,entrypoint;
 const run=args=>{calls.push(args);if(args[0]==='create'){owner=args[args.indexOf('--label')+1].split('=')[1];entrypoint=args[args.indexOf('--entrypoint')+1];return id;}if(args[0]==='start')return output;if(args[0]==='inspect')return JSON.stringify([{Id:id,Image:image,Config:{Labels:{'codex.public-release.cold-probe':changedOwner?'changed':owner}},State:{Running:false,ExitCode:0,OOMKilled:false},RestartCount:0,Mounts:[],HostConfig:{NetworkMode:'none'}}]);if(args[0]==='rm')return id;assert.fail('unexpected command');};
 return {calls,run,get entrypoint(){return entrypoint;}};
}
test('cold identity has no original mounts, network, environment or app command and is cached only by exact image/user/groups',()=>{
 const m=mock(),p=createPublicReleaseProbes(m),proof=p.identity(image,'node',['2000']);assert.deepEqual({uid:proof.uid,gid:proof.gid,groups:proof.groups},{uid:1000,gid:1000,groups:[1000,2000]});p.identity(image,'node',['2000']);assert.equal(m.calls.filter(c=>c[0]==='create').length,1);assert.equal(m.entrypoint,'/bin/sh');const c=m.calls[0];for(const x of ['--network','--read-only','--cap-drop','--pids-limit','--security-opt','--pull'])assert(c.includes(x));assert(!c.some(v=>['--mount','-v','--env-file','-e'].includes(v)));assert.deepEqual(m.calls.at(-1),['rm','-f',id]);
});
test('malformed identity is refused; cleanup never removes a container whose ownership changed',()=>{
 for(const output of ['0\n0\n0\nextra','1000\n1000\n2000','-1\n0\n0']){const m=mock({output});assert.throws(()=>createPublicReleaseProbes(m).identity(image),/IDENTITY_INVALID/);assert.equal(m.calls.at(-1)[0],'rm');}
 const m=mock({changedOwner:true});assert.throws(()=>createPublicReleaseProbes(m).identity(image),/CLEANUP_SCOPE_CHANGED/);assert(!m.calls.some(c=>c[0]==='rm'));
});
test('inventory permits health transitions but refuses protected identity, restart and inventory changes',()=>{
 const c=i=>({Id:digest(i),Name:'/'+i,Image:image,Config:{Env:[],Labels:{}},HostConfig:{},Mounts:[],NetworkSettings:{Networks:{}},State:{Running:true,Paused:false,StartedAt:'2026-12-07T00:00:00Z'},RestartCount:0}),cs=['api','executor','qq','web','db'].map(c),review={schemaVersion:'agent-public-release-review-v1',executionLocked:true,roles:cs.slice(0,4).map((c,i)=>({role:['api','executor','qq','web'][i],original:containerReceipt(c)})),protectedContainers:[containerReceipt(cs[4])]};
 cs[4].State.Health={Status:'healthy'};assertPublicReleaseInventory(review,cs);for(const mutate of [v=>v.pop(),v=>v[4].RestartCount++,v=>v[0].Config.Env.push('BUDGET=changed')]){const changed=structuredClone(cs);mutate(changed);assert.throws(()=>assertPublicReleaseInventory(review,changed),/INVENTORY_CHANGED/);}
});
