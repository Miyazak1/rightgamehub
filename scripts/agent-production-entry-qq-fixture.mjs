import fs from 'node:fs';import {createRequire} from 'node:module';import {once} from 'node:events';
import {parseConfig} from '../apps/qq-channel/src/config.mjs';
import {createQQChannelPluginHost} from '../apps/qq-channel/src/plugin-catalog.mjs';
const s=JSON.parse(fs.readFileSync('/config/production-entry.private.json','utf8')),raw=JSON.parse(fs.readFileSync('/config/qq-fixture.json','utf8'));
if(s.schemaVersion!=='local-production-entry-v1'||raw.botId!=='100000001'||process.env.QQ_AGENT_CONTEXT_ENABLED!=='true')throw Error('SYNTHETIC_FORMAL_QQ_REQUIRED');
const requireQQ=createRequire(new URL('../apps/qq-channel/package.json',import.meta.url)),{Pool}=requireQQ('pg'),{WebSocket}=requireQQ('ws'),config=parseConfig(raw,process.env),pool=new Pool({connectionString:config.databaseUrl,max:5});
let runtime,running,socket,remote=80000;const replies=[],results={nativeMode:'synthetic',actualGroupMessagesSent:false};
const fail=code=>{throw Object.assign(Error(code),{code});},sleep=ms=>new Promise(r=>setTimeout(r,ms));
const connect=async()=>{socket=new WebSocket('ws://127.0.0.1:'+config.port+'/onebot/v11',{headers:{authorization:'Bearer '+config.accessToken,'x-self-id':config.botId}});socket.on('message',bytes=>{const v=JSON.parse(String(bytes));if(v.action!=='send_group_msg')return;const parts=v.params.message,reply=parts.find(x=>x.type==='reply');replies.push({to:String(reply.data.id),text:parts.filter(x=>x.type==='text').map(x=>x.data.text).join('').trim()});socket.send(JSON.stringify({echo:v.echo,status:'ok',retcode:0,data:{message_id:++remote}}));});await once(socket,'open');};
const event=(id,text,user='100000003',quote=null)=>({post_type:'message',message_type:'group',self_id:Number(config.botId),group_id:Number(config.groupId),user_id:Number(user),message_id:id,message:[...(quote?[{type:'reply',data:{id:String(quote)}}]:[]),{type:'at',data:{qq:config.botId}},{type:'text',data:{text:' '+text}}]});
const send=async e=>{socket.send(JSON.stringify(e));for(let i=0;i<120;i++){const r=replies.find(x=>x.to===String(e.message_id));if(r)return r.text;await sleep(250);}fail('SYNTHETIC_FORMAL_REPLY_TIMEOUT');};
try{
 runtime=await createQQChannelPluginHost({env:process.env}).bindChannel({id:'mooyu.qq',version:'1.0.0'},{config,pool,managed:true,useAgent:true,env:process.env,napcatFactory:()=>({maintain:async()=>{},isReady:()=>true,stop(){},inspect:()=>({available:true,loggedIn:true,coreReady:true,groupReady:true,observation:'fresh'})}),log:v=>{if(['listening','control-listening','worker-waiting'].includes(v.event))console.log(JSON.stringify({event:v.event,code:v.code}));}});
 await runtime.start();running=runtime.run();console.log(JSON.stringify({result:'SYNTHETIC_FORMAL_QQ_READY',nativeMode:'synthetic'}));
 let ready=false;for(let i=0;i<240;i++){if(fs.existsSync('/config/qq-test-start.private.json')){ready=true;break;}await sleep(500);}if(!ready)fail('SYNTHETIC_FORMAL_START_TIMEOUT');
 await connect();const proposal=await send(event(1001,'记忆 设置：我希望回答简短')),match=proposal.match(/记忆 确认 ([a-f0-9]{8}\/1)/u);if(!match)fail('SYNTHETIC_FORMAL_PROPOSAL_INVALID');
 const key=match[1].split('/')[0],confirmationEvent=event(1002,'记忆 确认 '+key+'/1');if(!(await send(confirmationEvent)).includes('偏好已确认'))fail('SYNTHETIC_FORMAL_CONFIRM_FAILED');
 const deliveredBeforeDuplicate=replies.length;socket.send(JSON.stringify(confirmationEvent));await sleep(2000);if(replies.length!==deliveredBeforeDuplicate)fail('SYNTHETIC_FORMAL_DUPLICATE_REPLY');results.duplicateNoSecondReply=true;
 if(!(await send(event(1003,'记忆 帮助','100000003',1001))).startsWith('记忆管理'))fail('SYNTHETIC_FORMAL_QUOTE_CONTROL_FAILED');results.quoteOnlyData=true;
 const foreign=await send(event(1004,'记忆 确认 '+key+'/1','100000004'));if(foreign.includes('偏好已确认'))fail('SYNTHETIC_FORMAL_FOREIGN_CONFIRMED');
 const stale=await send(event(1005,'记忆 确认 '+key+'/1'));if(stale.includes('偏好已确认'))fail('SYNTHETIC_FORMAL_STALE_CONFIRMED');
 if(!(await send(event(1006,'记忆 撤回 '+key+'/2'))).includes('偏好已撤回'))fail('SYNTHETIC_FORMAL_REVOKE_FAILED');
 socket.close();await once(socket,'close');await sleep(300);await connect();if(!(await send(event(1007,'记忆 列表'))).includes('revoked'))fail('SYNTHETIC_FORMAL_RECONNECT_FAILED');results.socketReconnect=true;
 const count=(await pool.query('SELECT count(*)::int n FROM mooyu_qq.messages')).rows[0].n;if(count!==7)fail('SYNTHETIC_FORMAL_DUPLICATE_MESSAGE');
 const states=(await pool.query('SELECT status,count(*)::int n FROM mooyu_qq.messages GROUP BY status')).rows;if(states.length!==1||states[0].status!=='delivered'||states[0].n!==7)fail('SYNTHETIC_FORMAL_UNDELIVERED');
 const prepared=(await pool.query("SELECT details FROM mooyu_qq.events WHERE message_id='1003' AND event_type='message-context-submission-v2'")).rows[0]?.details;
 if(prepared?.prepared?.referenceResolution?.state!=='resolved')fail('SYNTHETIC_FORMAL_QUOTE_UNRESOLVED');
 console.log(JSON.stringify({result:'FORMAL_QQ_PROTOCOL_ACCEPTED',...results,newMessages:7,delivered:7,duplicateMessages:0,contextProtocol:runtime.status().contextProtocol,quoteResolved:true,foreignAndStaleNotConfirmed:true,onlineTouched:false}));
}catch(e){console.error(JSON.stringify({result:'FORMAL_QQ_PROTOCOL_FAILED',code:e.code??'LOCAL_FORMAL_QQ_FAILED',...results}));process.exitCode=1;}
finally{socket?.close();runtime?.stop();await running;await runtime?.close();await pool.end();}
