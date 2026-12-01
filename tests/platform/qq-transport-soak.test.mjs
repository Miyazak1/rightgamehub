import test from 'node:test';import assert from 'node:assert/strict';import {once} from 'node:events';import {createRequire} from 'node:module';import {randomUUID} from 'node:crypto';
import {parseConfig} from '../../apps/qq-channel/src/config.mjs';import {OneBotGateway} from '../../apps/qq-channel/src/onebot.mjs';import {createQQChannelRuntime} from '../../apps/qq-channel/src/plugins/qq/runtime.mjs';import {createQQMessageContextAdapter} from '../../apps/qq-channel/src/message-context.mjs';
const {WebSocket}=createRequire(new URL('../../apps/qq-channel/package.json',import.meta.url))('ws'),sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('three-minute real socket soak preserves native sampling during a blocked task and bounds reconnect/uncertain sends',{timeout:420000},async()=>{
 const seconds=Number(process.env.QQ_SOAK_SECONDS??180);assert(Number.isInteger(seconds)&&seconds>=180&&seconds<=300);
 const agentId=randomUUID(),config=parseConfig({enabled:true,botId:'100000001',groupId:'100000002',allowedUsers:['100000003'],userMinuteMessages:10,groupMinuteMessages:20},{QQ_DATABASE_URL:'postgresql://127.0.0.1/mooyu_qq_local_soak',QQ_ACCESS_TOKEN:'synthetic-soak-token-'.repeat(3)}),seen=new Set();
 let nativeSamples=0,received=0,duplicates=0,ignored=0,statusReads=0,releaseTask,gateway,socket,holdAck=false,rejectAdmission=false,acks=0,uncertain=0,peakClients=0;
 const messageContext=createQQMessageContextAdapter({agentId,sharedQuotes:true}),repository={control:true,agentBridge:true,messageContext,enableControl:async()=>{},enableAgentBridge:async()=>{},check:async()=>config,locked:async f=>f({}),recover:async()=>{},agentPending:async()=>new Promise(r=>releaseTask=()=>r(null)),next:async()=>null,
  admit:async event=>{if(rejectAdmission){rejectAdmission=false;throw Error('synthetic inbox outage');}const input=messageContext.parseInbound(config,event);if(!input){ignored++;return{accepted:false};}received++;const duplicate=seen.has(input.messageId);if(duplicate)duplicates++;else seen.add(input.messageId);return{accepted:true,duplicate};}};
 const runtime=createQQChannelRuntime({config,pool:{},repository,managed:true,useAgent:true,channelSecret:'c'.repeat(64),client:async()=>assert.fail('no platform call expected'),contextClient:async()=>assert.fail('no platform call expected'),env:{QQ_ADMIN_AGENT_USER_ID:agentId,QQ_AGENT_CONTEXT_ENABLED:'true',QQ_AGENT_SHARED_QUOTES_ENABLED:'true'},gatewayFactory:(c,o)=>gateway=new OneBotGateway(c,{...o,actionTimeoutMs:1000}),napcatFactory:()=>({maintain:async()=>nativeSamples++,isReady:()=>true,stop(){}}),controlFactory:async()=>({address:{port:1},close:async()=>{}})});
 const wait=async predicate=>{for(let i=0;i<200;i++){if(predicate())return;await sleep(10);}assert.fail('socket condition timeout');};
 const connect=async()=>{socket=new WebSocket('ws://127.0.0.1:'+gateway.server.address().port+'/onebot/v11',{headers:{authorization:'Bearer '+config.accessToken,'x-self-id':config.botId}});socket.on('message',bytes=>{const action=JSON.parse(String(bytes));if(holdAck){holdAck=false;socket.close();return;}acks++;socket.send(JSON.stringify({echo:action.echo,status:'ok',retcode:0,data:{message_id:800000+acks}}));});await once(socket,'open');await wait(()=>gateway.connected());peakClients=Math.max(peakClients,gateway.wss.clients.size);};
 const disconnect=async()=>{if(socket.readyState===WebSocket.OPEN){const closed=once(socket,'close');socket.close();await closed;}await wait(()=>!gateway.connected());};
 let blocked;
 try{
  await runtime.start();await connect();blocked=runtime.tick();await wait(()=>Boolean(releaseTask));const started=Date.now();
  for(let i=0;i<60;i++){
   const event={post_type:'message',message_type:'group',self_id:Number(config.botId),group_id:Number(config.groupId),user_id:100000003,message_id:1000+i,message:[{type:'at',data:{qq:config.botId}},{type:'text',data:{text:'synthetic socket soak '+i}}]};
   const previous=received;socket.send(JSON.stringify(event));await wait(()=>received>previous);
   if(i%7===0){socket.send(JSON.stringify(event));await wait(()=>duplicates>=Math.floor(i/7)+1);}
   if(i%15===0){socket.send(JSON.stringify({...event,group_id:100000099}));await wait(()=>ignored>=Math.floor(i/15)+1);}
   for(let j=0;j<1000;j++){assert.equal(runtime.status().started,true);statusReads++;}
   const row={message_id:String(1000+i),user_id:'100000003',reply:'synthetic acknowledgement'};
   if(i===20){holdAck=true;await assert.rejects(gateway.send(row),{code:'QQ_DELIVERY_UNCERTAIN'});uncertain++;await wait(()=>!gateway.connected());}
   else await gateway.send(row);
   assert.equal(gateway.pending.size,0);await disconnect();await connect();
   const due=started+(i+1)*seconds*1000/60;await sleep(Math.max(0,due-Date.now()));
  }
  const elapsed=Date.now()-started;assert(elapsed>=seconds*1000-10);assert(nativeSamples>=Math.floor(seconds/5)-2);assert(nativeSamples<=Math.ceil(elapsed/5000)+3);assert.equal(seen.size,60);assert.equal(uncertain,1);assert.equal(peakClients,1);assert.equal(gateway.pending.size,0);
  console.log(JSON.stringify({result:'QQ_SOCKET_SOAK_ACCEPTED',elapsedMilliseconds:elapsed,reconnectCycles:60,nativeSamples,statusReads,uniqueSyntheticMessages:seen.size,duplicateFrames:duplicates,wrongGroupIgnored:ignored,acknowledgedSends:acks,uncertainSends:uncertain,pendingActions:gateway.pending.size,peakSocketClients:peakClients,backendTaskStayedBlocked:true,nativeBackend:'synthetic; real sampling timers',realQQLoginUsed:false,realModelCalls:0,oldTasksRetried:false}));
 }finally{releaseTask?.();await blocked;await runtime.close();socket?.terminate();}
});
