import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {QQRepository} from '../../apps/qq-channel/src/repository.mjs';
import {createQQMessageContextAdapter} from '../../apps/qq-channel/src/message-context.mjs';
import {BANTER_PLUGIN} from '../../apps/api/src/agent-plugins/banter/contracts.mjs';
const config={enabled:true,botId:'100000001',groupId:'100000002',allowedUsers:['100000003'],maxInputBytes:2000},event={post_type:'message',message_type:'group',self_id:100000001,group_id:100000002,user_id:100000003,message_id:42,message:[{type:'text',data:{text:'继续接招'}}]};
const binding={schemaVersion:'agent-mode-binding-v1',plugin:BANTER_PLUGIN,sessionId:randomUUID(),revision:1};
function fixture(naturalAdmission){let accepted=0;const f={config:{...config},naturalAdmission,messageContext:createQQMessageContextAdapter({agentId:randomUUID()}),check:async()=>f.config,accept:async(e,inbound,modeBinding)=>{assert.equal(inbound,true);const input=f.messageContext.parseInbound(f.config,e,{modeBinding});if(input)accepted++;return{accepted:Boolean(input),input};}};return{f,receive:e=>QQRepository.prototype.admit.call(f,e),count:()=>accepted};}
test('worker naturally admits only a genuine current server binding and keeps no-mention metadata without broadening default intake',async()=>{
 const closed=fixture(null);assert.equal((await closed.receive(event)).accepted,false);
 let probes=0;const x=fixture(async(_config,candidate)=>{probes++;assert.deepEqual(candidate.channelSource.mentions,[]);assert.equal(candidate.channelSource.schemaVersion,'qq-message-probe-v1');return{allowed:true,modeBinding:binding};});
 const r=await x.receive(event);assert.equal(r.accepted,true);assert.deepEqual(r.input.channelSource.mentions,[]);assert.equal(r.input.channelSource.schemaVersion,'qq-message-source-v3');assert.equal(probes,1);
 assert.equal((await x.receive({...event,user_id:100000004})).accepted,false);assert.equal(probes,1);
 const mentioned={...event,message:[{type:'at',data:{qq:config.botId}},...event.message]};assert.equal((await x.receive(mentioned)).accepted,true);assert.equal(probes,1);
});
test('unavailable or malformed mode responses are ignored at admission rather than tearing down the native transport',async()=>{
 for(const respond of [async()=>{throw Error('synthetic platform outage');},async()=>({allowed:true,modeBinding:{}}),async()=>({allowed:false,modeBinding:null})]){const x=fixture(respond);assert.equal((await x.receive(event)).accepted,false);assert.equal(x.count(),0);}
 const x=fixture(async()=>{x.f.config={...config,allowedUsers:[]};return{allowed:true,modeBinding:binding};});assert.equal((await x.receive(event)).accepted,false);assert.equal(x.count(),0);
});
test('an explicitly mentioned stop also obtains current mode proof before entering the reserved control path',async()=>{
 let probes=0;const x=fixture(async()=>{probes++;return{allowed:true,modeBinding:binding};});
 const stop={...event,message:[{type:'at',data:{qq:config.botId}},{type:'text',data:{text:'停嘴'}}]};const result=await x.receive(stop);
 assert.equal(probes,1);assert.equal(result.input.channelSource.schemaVersion,'qq-message-source-v3');assert.deepEqual(result.input.channelSource.mentions,[config.botId]);
});
