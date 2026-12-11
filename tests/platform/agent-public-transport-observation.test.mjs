import test from 'node:test';import assert from 'node:assert/strict';
import {observeReconnect} from '../../scripts/agent-public-transport-observation.mjs';
const initial={localIP:'172.19.0.3',localPort:6700,peerIP:'172.19.0.2',peerPort:38543},expectedBinding={botId:'123456',groupId:'654321'};
const sample=now=>({binding:{botId:expectedBinding.botId},groupId:expectedBinding.groupId,paperEnabled:false,runtime:{snapshotVersion:2,available:true,loggedIn:true,coreReady:true,accountMatches:true,groupReady:true,connected:true,observation:'fresh',restartRequired:false,verifiedAt:new Date(now).toISOString()}});
test('public recovery accepts a separately declared identity and exact tuple without legacy account bindings',async()=>{
 let now=100000,reads=0;
 const result=await observeReconnect({initial,expectedBinding,faultAt:now,now:()=>now,sleep:async()=>{now+=1000;},readTuple:()=>{reads++;return {...initial,peerPort:38544};},readSample:()=>sample(now)});
 assert.equal(result.freshHealthySnapshots,3);assert.equal(reads,4);assert.equal(result.loginRetained,true);
});
test('wrong identity, changed endpoint, stale or reused snapshots and unhealthy state cannot prove recovery',async()=>{
 const mutations=[s=>{s.binding.botId='987654';},s=>{s.groupId='456789';},s=>{s.paperEnabled=true;},s=>{s.runtime.restartRequired=true;},s=>{s.runtime.verifiedAt=new Date(100000).toISOString();},s=>{s.runtime.verifiedAt=new Date(50000).toISOString();},s=>{s.runtime.connected=false;}];
 for(const mutate of [...mutations,null]){
  let now=100000;
  await assert.rejects(observeReconnect({initial,expectedBinding,faultAt:now,timeout:5000,now:()=>now,sleep:async()=>{now+=1000;},readTuple:()=>({...initial,peerPort:38544,...(mutate?{}:{peerIP:'172.19.0.8'})}),readSample:()=>{const s=sample(now);mutate?.(s);return s;}}),/AUTOMATIC_RECONNECT_NOT_PROVEN_NO_RETRY/);
 }
});
test('invalid scope and unbounded deadlines fail before observation; backward clocks are refused',async()=>{
 let calls=0;const base={initial,expectedBinding,faultAt:100000,now:()=>100000,readTuple:()=>{calls++;return initial;},readSample:()=>{calls++;return sample(100000);}};
 for(const extra of [{expectedBinding:null},{expectedBinding:{...expectedBinding,allowAny:true}},{timeout:Infinity},{timeout:90001},{timeout:0},{faultAt:NaN},{faultAt:100001}])await assert.rejects(observeReconnect({...base,...extra}));
 assert.equal(calls,0);let now=100000;
 await assert.rejects(observeReconnect({...base,now:()=>now,sleep:async()=>{now--;}}),/MONOTONIC_TRANSPORT_CLOCK_REQUIRED/);
});
