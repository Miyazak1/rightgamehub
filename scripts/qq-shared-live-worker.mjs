import fs from 'node:fs';import http from 'node:http';import{createHash}from'node:crypto';import{createRequire}from'node:module';
import {parseConfig}from'../apps/qq-channel/src/config.mjs';import{QQRepository}from'../apps/qq-channel/src/repository.mjs';
import {createQQMessageContextAdapter}from'../apps/qq-channel/src/message-context.mjs';import{createQQAgentClient,createQQContextAgentClient}from'../apps/qq-channel/src/agent-bridge.mjs';
import {createQQChannelPluginHost}from'../apps/qq-channel/src/plugin-catalog.mjs';import{OneBotGateway}from'../apps/qq-channel/src/onebot.mjs';
const s=JSON.parse(fs.readFileSync('/config/worker.private.json','utf8'));
if(s.schemaVersion!=='qq-shared-live-worker-v1'||!/^qq_shared_live_[a-f0-9]{32}$/.test(s.labId)||s.config.botId!=='3922489710')throw Error('LOCAL_LIVE_SCOPE_REQUIRED');
let sharedQuoteAcceptance=false;
try{const a=JSON.parse(fs.readFileSync('/config/shared-quote-acceptance.private.json','utf8'));if(a.schemaVersion!=='qq-shared-quote-local-v1'||a.labId!==s.labId||a.enabled!==true)throw Error('LOCAL_SHARED_QUOTE_SCOPE_REQUIRED');sharedQuoteAcceptance=true;}catch(error){if(error.code!=='ENOENT')throw error;}
if(sharedQuoteAcceptance)s.env={...s.env,QQ_AGENT_CONTEXT_ENABLED:'true',QQ_AGENT_SHARED_QUOTES_ENABLED:'true'};
const{Pool}=createRequire(new URL('../apps/qq-channel/package.json',import.meta.url))('pg'),config=parseConfig(s.config,s.env),pool=new Pool({connectionString:config.databaseUrl,max:6,statement_timeout:10000});
const repository=new QQRepository(pool,config,{messageContext:createQQMessageContextAdapter({agentId:s.agentId,sharedQuotes:sharedQuoteAcceptance})});
const ingress={observed:0,marked:0,accepted:0,rejected:0,replayed:0,disconnects:0},host=createQQChannelPluginHost({env:s.env});let runtime,gateway,last=null,control;
const log=v=>{if(['listening','control-listening','gateway-connected','gateway-disconnected','worker-waiting','admission','admission-failed'].includes(v.event))console.log(JSON.stringify({at:new Date().toISOString(),event:v.event,code:v.code??null}));};
async function receive(event,handler){
 ingress.observed++;const text=Array.isArray(event?.message)?event.message.filter(x=>x?.type==='text').map(x=>x.data?.text??'').join(''):'';
 if(!text.includes(s.marker)&&!/^会话(?:\s|$)/u.test(text.trim())&&!/^记忆(?:\s|$)/u.test(text.trim()))return{accepted:false,code:'LOCAL_TEST_SCOPE_ONLY'};ingress.marked++;
 const result=await handler(event);ingress[result.accepted?'accepted':'rejected']++;
 if(result.accepted&&!result.duplicate)last={at:Date.now(),event:structuredClone(event)};
 return result;
}
async function main(){
 if(!(await pool.query("SELECT to_regclass('mooyu_qq.settings') IS NOT NULL AS present")).rows[0].present)await repository.initialize();
 const options={url:'http://api:3090',secret:s.secret,agentId:s.agentId};
 runtime=await host.bindChannel({id:'mooyu.qq',version:'1.0.0'},{config,pool,repository,managed:true,useAgent:true,env:s.env,channelSecret:s.secret,client:createQQAgentClient(options),contextClient:createQQContextAgentClient(options),
  gatewayFactory:(cfg,o)=>gateway=new OneBotGateway(cfg,{...o,receive:event=>receive(event,o.receive)}),log});
 await runtime.start();
 control=http.createServer(async(req,res)=>{
  const send=(status,value)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(value));};
  if(req.headers.authorization!=='Bearer '+s.testActionToken)return send(401,{code:'AUTH_REQUIRED'});
  try{
   if(req.method==='GET'&&req.url==='/test-state')return send(200,{ingress,connected:gateway.connected(),states:(await repository.status()).states,lastNewTestMessage:last?{ageSeconds:Math.floor((Date.now()-last.at)/1000),idSha256:createHash('sha256').update(String(last.event.message_id)).digest('hex')}:null});
   if(req.method==='POST'&&req.url==='/replay-last'){
    if(!last||Date.now()-last.at>600000)throw Error('FRESH_NEW_TEST_MESSAGE_REQUIRED');
    const result=await runtime.receive(structuredClone(last.event));ingress.replayed++;return send(200,{accepted:result.accepted,duplicate:result.duplicate===true});
   }
   if(req.method==='POST'&&req.url==='/disconnect-transport'){
    const pending=await pool.query("SELECT count(*)::int AS n FROM mooyu_qq.messages WHERE channel_id=$1 AND status IN('queued','generating','ready','sending')",[config.channelId]);
    if(pending.rows[0].n!==0||!gateway.connected())throw Error('IDLE_CONNECTED_LAB_REQUIRED');
    ingress.disconnects++;gateway.socket.terminate();return send(200,{localTransportDisconnected:true,loginRequested:false,servicesRestarted:false});
   }
   send(404,{code:'NOT_FOUND'});
  }catch(e){send(409,{code:/^[A-Z0-9_]+$/.test(e.message??'')?e.message:'LOCAL_ACTION_FAILED'});}
 });
 await new Promise((resolve,reject)=>{control.once('error',reject);control.listen(6790,'0.0.0.0',resolve);});
 await runtime.run();
}
const stop=()=>runtime?.stop();process.once('SIGTERM',stop);process.once('SIGINT',stop);
main().catch(e=>{log({event:'worker-waiting',code:e.code??'LOCAL_LIVE_WORKER_FAILED'});process.exitCode=1;}).finally(async()=>{await runtime?.close();if(control)await new Promise(r=>control.close(r));await pool.end();});
