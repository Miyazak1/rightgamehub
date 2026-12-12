// Channel image contracts: actual local sockets, no API-host/database imports.
import test from 'node:test';import assert from 'node:assert/strict';import {once} from 'node:events';import {createRequire} from 'node:module';import {randomBytes} from 'node:crypto';
import {OneBotGateway} from '../../apps/qq-channel/src/onebot.mjs';
import {parseConfig} from '../../apps/qq-channel/src/config.mjs';
import {parseInboundWithContext} from '../../apps/qq-channel/src/message-context.mjs';
import {createQQChannelRuntime} from '../../apps/qq-channel/src/plugins/qq/runtime.mjs';
import {createQQChannelPluginHost} from '../../apps/qq-channel/src/plugin-catalog.mjs';
const {WebSocket}=createRequire(new URL('../../apps/qq-channel/package.json',import.meta.url))('ws');
const config=()=>parseConfig({enabled:true,botId:'100000001',groupId:'100000002',allowedUsers:['100000003']},{QQ_ACCESS_TOKEN:randomBytes(32).toString('hex'),QQ_DATABASE_URL:'postgresql://127.0.0.1/mooyu_qq_local_packaged'});
const message=c=>({post_type:'message',message_type:'group',self_id:Number(c.botId),group_id:Number(c.groupId),user_id:100000003,message_id:42,time:Math.floor(Date.now()/1000),message:[{type:'reply',data:{id:'5151'}},{type:'at',data:{qq:c.botId}},{type:'text',data:{text:'只返回引用中的数字'}}]});
async function fixture(t){const c=config(),events=[];let receive;const incoming=new Promise(resolve=>receive=resolve),gateway=new OneBotGateway({...c,port:0,listenHost:'127.0.0.1'},{receive:event=>{events.push(event);receive(event);}}),address=await gateway.start();t.after(()=>gateway.stop());return{c,events,gateway,incoming,async connect(token=c.accessToken){const socket=new WebSocket('ws://127.0.0.1:'+address.port+'/onebot/v11',{headers:{authorization:'Bearer '+token,'x-self-id':c.botId}});t.after(()=>socket.terminate());await once(socket,'open');return socket;}};}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('packaged channel keeps plugin identity and rejects invalid flags before touching a pool',()=>{
 const host=createQQChannelPluginHost({env:{}});assert.equal(host.requirePlugin('mooyu.qq').version,'1.0.0');let queries=0;
 assert.throws(()=>createQQChannelRuntime({config:config(),pool:{query(){queries++;}},managed:true,useAgent:true,env:{QQ_AGENT_CONTEXT_ENABLED:'invalid'}}),{code:'QQ_AGENT_CONTEXT_ENABLE_FLAG_INVALID'});assert.equal(queries,0);
});
test('packaged native quote admission retains exact source and rejects outsiders or ambiguous quotes',()=>{
 const c=config(),event=message(c),parsed=parseInboundWithContext(c,event);assert(parsed);assert.equal(parsed.channelSource.replyMessageId,'5151');assert.equal(parsed.channelSource.userId,'100000003');
 assert.equal(parseInboundWithContext(c,{...event,user_id:100000004}),null);assert.equal(parseInboundWithContext(c,{...event,group_id:100000009}),null);assert.equal(parseInboundWithContext(c,{...event,message:[...event.message,{type:'reply',data:{id:'6161'}}]}),null);
});
test('packaged socket rejects a wrong token without admitting a message',async t=>{
 const f=await fixture(t);await assert.rejects(f.connect('wrong-isolated-token'),/403/);assert.equal(f.gateway.connected(),false);assert.equal(f.events.length,0);
});
test('packaged socket receives a new event and sends the original quote and attribution',async t=>{
 const f=await fixture(t),socket=await f.connect(),event=message(f.c);socket.send(JSON.stringify(event));await f.incoming;assert.deepEqual(f.events,[event]);
 const received=once(socket,'message'),delivery=f.gateway.send({message_id:'42',reply_to_message_id:'5151',user_id:'100000003',origin_group_id:'100000002',reply:'引用验收8137'}),frame=JSON.parse((await received)[0]);assert.equal(frame.action,'send_group_msg');assert.deepEqual(frame.params.message.slice(0,2),[{type:'reply',data:{id:'5151'}},{type:'at',data:{qq:'100000003'}}]);socket.send(JSON.stringify({echo:frame.echo,status:'ok',retcode:0,data:{message_id:7001}}));assert.equal(await delivery,'7001');
});
test('uncertain delivery is retained as uncertain and a new connection does not replay it',async t=>{
 const f=await fixture(t),first=await f.connect(),frame=once(first,'message'),pending=f.gateway.send({message_id:'43',user_id:'100000003',reply:'本地未确认发送'});await frame;const disconnected=once(first,'close');first.close();await assert.rejects(pending,{code:'QQ_DELIVERY_UNCERTAIN'});await disconnected;await turn();
 const second=await f.connect();let replayed=0;second.on('message',()=>replayed++);await new Promise(resolve=>setTimeout(resolve,30));assert.equal(replayed,0);
 const next=once(second,'message'),delivery=f.gateway.send({message_id:'44',user_id:'100000003',reply:'新的恢复验收'}),sent=JSON.parse((await next)[0]);second.send(JSON.stringify({echo:sent.echo,status:'ok',retcode:0,data:{message_id:7002}}));assert.equal(await delivery,'7002');assert.equal(replayed,1);
});
