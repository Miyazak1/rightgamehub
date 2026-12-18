import {readFile} from 'node:fs/promises';
import {QQRepository} from '../../repository.mjs';
import {QQService,createQQProvider} from '../../service.mjs';
import {OneBotGateway} from '../../onebot.mjs';
import {QQAgentBridge,createQQAgentClient,createQQContextAgentClient} from '../../agent-bridge.mjs';
import {NapCatControl} from '../../napcat-control.mjs';
import {QQControlStore} from '../../control-store.mjs';
import {startQQControlServer} from '../../control-server.mjs';
import {createQQMessageContextAdapter} from '../../message-context.mjs';
import {createQQArticleSubmissionPlugin,submissionSettings} from '../article-submissions/index.mjs';
const fail=code=>{throw Object.assign(new Error(code),{code});};
// A trusted channel adapter. It owns no Agent key, model budget, login volume or database pool.
export function createQQChannelRuntime({config,pool,managed=false,useAgent=false,env=process.env,log=()=>{},assertAvailable=()=>{},binding={id:'mooyu.qq',version:'1.0.0'},repository=null,client=null,contextClient=null,provider=null,channelSecret=null,gatewayFactory=(c,o)=>new OneBotGateway(c,o),napcatFactory=o=>new NapCatControl(o),controlFactory=startQQControlServer}={}){
 if(!config||!pool||typeof managed!=='boolean'||typeof useAgent!=='boolean')fail('QQ_PLUGIN_CONFIG_REQUIRED');
 if(useAgent&&!managed)fail('QQ_AGENT_MANAGED_CHANNEL_REQUIRED');
 if(env.QQ_AGENT_CONTEXT_ENABLED!=null&&!['true','false'].includes(env.QQ_AGENT_CONTEXT_ENABLED))fail('QQ_AGENT_CONTEXT_ENABLE_FLAG_INVALID');
 if(env.QQ_AGENT_CONTEXT_ENABLED==='true'&&(!managed||!useAgent))fail('QQ_AGENT_CONTEXT_MANAGED_AGENT_REQUIRED');
 if(env.QQ_AGENT_SHARED_QUOTES_ENABLED!=null&&!['true','false'].includes(env.QQ_AGENT_SHARED_QUOTES_ENABLED))fail('QQ_AGENT_SHARED_QUOTE_FLAG_INVALID');
 if(env.QQ_AGENT_SHARED_QUOTES_ENABLED==='true'&&env.QQ_AGENT_CONTEXT_ENABLED!=='true')fail('QQ_AGENT_SHARED_QUOTE_CONTEXT_REQUIRED');
 if(env.QQ_AGENT_BANTER_ENABLED!==undefined&&!['true','false'].includes(env.QQ_AGENT_BANTER_ENABLED))fail('QQ_AGENT_MODE_FLAG_INVALID');
 if(env.QQ_AGENT_BANTER_ENABLED==='true'&&(env.QQ_AGENT_CONTEXT_ENABLED!=='true'||env.QQ_AGENT_SHARED_QUOTES_ENABLED!=='true'))fail('QQ_AGENT_MODE_CONTEXT_REQUIRED');
 repository??=new QQRepository(pool,config,{messageContext:env.QQ_AGENT_CONTEXT_ENABLED==='true'?createQQMessageContextAdapter({agentId:env.QQ_ADMIN_AGENT_USER_ID,sharedQuotes:env.QQ_AGENT_SHARED_QUOTES_ENABLED==='true'}):null});
 if(env.QQ_AGENT_CONTEXT_ENABLED==='true'&&!repository.messageContext)fail('QQ_AGENT_CONTEXT_REPOSITORY_REQUIRED');
 if(env.QQ_AGENT_SHARED_QUOTES_ENABLED==='true'&&repository.messageContext?.sharedQuoteVersion!==1)fail('QQ_AGENT_SHARED_QUOTE_REPOSITORY_REQUIRED');
 const articleSettings=submissionSettings(env);
 const controller=new AbortController();let service,articleSubmissions,gateway,napcat,control,starting=null,started=false,closed=false,lastFault=null,sampleTimer=null,sampling=null,lastSampleFault=null,lastSampleLogged=0;
 const status=()=>({plugin:{...binding},started,stopped:controller.signal.aborted,managed,executionMode:useAgent?'agent':'legacy',contextProtocol:useAgent&&(contextClient||env.QQ_AGENT_CONTEXT_ENABLED==='true')?'context-v2':'v1',articleIntakeConfigured:!!articleSettings,lastFault,paperEnabled:false});
 const pluginStatus=()=>{let enabled=true;try{assertAvailable();}catch{enabled=false;}return {plugins:[{...binding,kind:'channel',activeVersion:true,enabled}],channelRuntime:status()};};
 const available=()=>{assertAvailable();if(closed||controller.signal.aborted)fail('QQ_CHANNEL_RUNTIME_STOPPED');};
 const receive=async event=>{available();if(!started)fail('QQ_CHANNEL_NOT_STARTED');if(await articleSubmissions?.receive(event))return;return service.receive(event);};
 const stop=()=>{controller.abort();clearTimeout(sampleTimer);napcat?.stop?.();service?.stop();};
 const close=async()=>{if(closed)return;closed=true;stop();const results=await Promise.allSettled([control?.close(),gateway?.stop()]);const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;};
 const start=async()=>{
  available();if(started)return;if(starting)return starting;
  starting=(async()=>{try{
   if(managed)await repository.enableControl();await repository.check();available();
   const secret=managed?(channelSecret??await readFile(env.QQ_ADMIN_SECRET_FILE,'utf8')).trim():null;
   if(env.QQ_AGENT_BANTER_ENABLED==='true'){
    const modeClient=contextClient??createQQContextAgentClient({url:env.QQ_AGENT_API_URL??'http://api:3090',secret,agentId:env.QQ_ADMIN_AGENT_USER_ID});
    repository.naturalAdmission=(current,input)=>modeClient({operation:'mode-probe',origin:{channel:'qq',actorRef:input.userId,botId:current.botId,groupId:input.scope??current.groupId,conversationRef:[current.botId,input.scope??current.groupId,input.userId].join(':'),eventRef:input.messageId,...(input.capability?{capability:input.capability}:{})},input:{schemaVersion:'agent-banter-probe-v1',message:input.text,source:input.channelSource}},{signal:controller.signal});
   }
   let bridge=null;if(useAgent){await repository.enableAgentBridge();bridge=new QQAgentBridge({repository,client:client??createQQAgentClient({url:env.QQ_AGENT_API_URL??'http://api:3090',secret,agentId:env.QQ_ADMIN_AGENT_USER_ID}),contextClient:contextClient??(env.QQ_AGENT_CONTEXT_ENABLED==='true'?createQQContextAgentClient({url:env.QQ_AGENT_API_URL??'http://api:3090',secret,agentId:env.QQ_ADMIN_AGENT_USER_ID}):null)});}
   service=new QQService({config,repository,bridge,provider:useAgent?null:provider??createQQProvider({apiKey:env.DEEPSEEK_API_KEY,model:config.model}),log});
   gateway=gatewayFactory(config,{receive,log});service.gateway=gateway;
   if(articleSettings)articleSubmissions=createQQArticleSubmissionPlugin({settings:articleSettings,botId:config.botId,gateway,signal:controller.signal,log,readPolicy:()=>repository.check()});
   available();const address=await gateway.start();available();started=true;
   log({event:'listening',host:address.address,port:address.port,plugin:{...binding},paperEnabled:false});
   if(managed){
    napcat=napcatFactory({token:env.QQ_NAPCAT_TOKEN,accessToken:config.accessToken});
    const groupReady=current=>napcat.isReady?napcat.isReady(current):napcat.readyGroup===current.groupId;
    service.readiness=(current,row)=>row&&(!row.origin_group_id||row.origin_group_id===current.groupId)
      ? groupReady(current) : napcat.isAccountReady?.(current)??groupReady(current);
    control=await controlFactory({secret,agentUserId:env.QQ_ADMIN_AGENT_USER_ID,store:new QQControlStore(repository),napcat,gateway,pluginStatus});available();
    log({event:'control-listening',port:control.address.port,plugin:{...binding}});
    // One background owner samples native state independently of platform API
    // task processing. Browser reads only return that owner's snapshot.
    const sample=()=>{
     if(controller.signal.aborted||sampling)return;
     sampling=(async()=>{try{const current=await repository.check();if(!controller.signal.aborted)await napcat.maintain(current,()=>gateway.connected());lastSampleFault=null;}
      catch(error){const code=/^[A-Z0-9_]{1,80}$/u.test(error.code??'')?error.code:'QQ_STATUS_SAMPLE_UNAVAILABLE';lastFault={code,at:new Date().toISOString()};if(code!==lastSampleFault||Date.now()-lastSampleLogged>60000){log({event:'worker-waiting',code,plugin:{...binding}});lastSampleLogged=Date.now();lastSampleFault=code;}}
     })().finally(()=>{sampling=null;if(!controller.signal.aborted){sampleTimer=setTimeout(sample,5000);sampleTimer.unref();}});
    };
    sample();
   }
  }catch(error){await close().catch(()=>{});throw error;}})();return starting;
 };
 const tick=async()=>{if(controller.signal.aborted)return {idle:true};available();if(!started)fail('QQ_CHANNEL_NOT_STARTED');return service.tick();};
 const pause=ms=>new Promise(resolve=>{const timer=setTimeout(done,ms);function done(){clearTimeout(timer);controller.signal.removeEventListener('abort',done);resolve();}controller.signal.addEventListener('abort',done,{once:true});if(controller.signal.aborted)done();});
 const run=async()=>{
  if(!started)await start();let failures=0,lastError=null,lastLogged=0;
  while(!controller.signal.aborted&&!service.controller.signal.aborted){
   try{await tick();failures=0;lastError=null;}catch(error){
    failures++;const code=/^[A-Z0-9_]{1,80}$/u.test(error.code??'')?error.code:'QQ_DATABASE_OR_WORKER_UNAVAILABLE';
    lastFault={code,at:new Date().toISOString()};
    if(code!==lastError||Date.now()-lastLogged>60000){log({event:'worker-waiting',code,plugin:{...binding}});lastLogged=Date.now();lastError=code;}
   }
   await pause(Math.min(30000,1000*2**Math.min(failures,5)));
  }
 };
 return {start,run,receive,tick,stop,close,status};
}
