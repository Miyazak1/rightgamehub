// Public composition root. Construction never registers catalog/grants or starts work.
import {createApp} from './app.mjs';
import {loadAgentInteractionConfig} from './agent-interaction-config.mjs';
import {PostgresAgentInteractionRepository} from './agent-interaction-repository.mjs';
import {createAgentInteractionService} from './agent-interaction-service.mjs';
import {createBuiltinAgentPluginHost} from './agent-plugin-catalog.mjs';
import {createAgentRuntimeServices} from './agent-runtime-services.mjs';
import {createUnifiedAgentArchitecture} from './agent-unified-architecture.mjs';
import {createAgentInteractionRuntime} from './agent-interaction-runtime.mjs';
import {createPlatformAgentTools} from './platform-agent-tools.mjs';
import {createAgentCapabilityService} from './agent-capability-service.mjs';
import {inspectCommonEvolution} from './agent-common-schema-evolution.mjs';
import {loadCommonEvolution} from './agent-common-schema-evolution.mjs';
import {registerAgentInteractionRoutes,createAgentWebAssistantAdapter} from './agent-interaction-routes.mjs';
import {registerAgentChannelMessageRoutes} from './agent-channel-message-routes.mjs';
import {registerPlatformAssistantRoutes} from './platform-assistant.mjs';
import {registerPlatformAgentRoutes} from './platform-agent-tools.mjs';
import {assertPublicConsumerStartupWindow} from './agent-public-startup-window.mjs';
const fail=code=>{throw Object.assign(Error(code),{code,statusCode:503});};
export function createPublicAgentComposition({pool,env,root,practiceService,platformTools,catalogService,discoveryCampaignService,readQQPolicy,providerAdapter,clock}){
 if(!pool?.query||!pool?.connect||!env||typeof root!=='string'||!practiceService)fail('AGENT_PUBLIC_COMPOSITION_INPUT_REQUIRED');
 const config=loadAgentInteractionConfig(env);if(!config.enabled)fail('AGENT_PUBLIC_UNIFIED_REQUIRED');
 const repository=new PostgresAgentInteractionRepository(pool),pluginHost=createBuiltinAgentPluginHost({env});
 if(config.unified)pluginHost.validateConfiguration({env,agentId:config.agentId});
 const baseTools=platformTools??createPlatformAgentTools({practiceService,capabilityService:createAgentCapabilityService({catalogService,discoveryCampaignService,siteOrigin:env.GAME_SHARE_SITE_ORIGIN})});
 const baseService=createAgentInteractionService({repository,agentId:config.agentId,readQQPolicy:env.QQ_ADMIN_ENABLED==='true'?readQQPolicy:undefined,pluginHost});
 const ports=config.unified?createAgentRuntimeServices({pool,env,providerAdapter}):null,workers=new Set();let closing=null;
 const architecture=config.unified?createUnifiedAgentArchitecture({pool,repository,service:baseService,ports,practiceService,platformTools:baseTools,clock,memoryControls:true,compatibility:config.compatibility,sharedSessionsEnabled:config.sharedSessions,summariesEnabled:config.summaries,banterEnabled:config.banter}):null;
 const service=architecture?.guardedInteractions??baseService,tools=architecture?.platformTools??baseTools;
 async function migrationStatus(){const state=await inspectCommonEvolution({pool,root}),latest=(await loadCommonEvolution(root)).releases.length;return {ready:state.commonContractVerified&&state.revision===latest,publicRevision:state.revision,origin:state.origin,legacyHistoryWritten:false,readyToDeploy:false};}
 async function assertReady(){
  const schema=await migrationStatus();if(!schema.ready)fail('AGENT_PUBLIC_SCHEMA_UPGRADE_REQUIRED');await repository.agent(config.agentId);
  // Legacy operation must not silently bypass previously governed memories.
  // This is the original downgrade guard, shared by API and worker admission.
  if(!config.unified&&(await pool.query('SELECT EXISTS(SELECT 1 FROM agent_memory_entries WHERE agent_user_id=$1) AS present',[config.agentId])).rows[0]?.present)fail('AGENT_UNIFIED_GUARDED_FALLBACK_REQUIRED');
  return {...schema,agentId:config.agentId,architecture:config.mode,capabilities:await service.capabilities()};
 }
 function registerRoutes(app,{requireAuth,channelSecret}){
  architecture?.registerRoutes(app,{requireAuth});
  const qqEnabled=env.QQ_ADMIN_ENABLED==='true';
  registerAgentInteractionRoutes(app,{service,requireAuth,channelSecret:qqEnabled?channelSecret:undefined});
  if(architecture)registerAgentChannelMessageRoutes(app,{service:architecture.channelService,requireAuth,channelSecret:qqEnabled?channelSecret:undefined,enableQQ:qqEnabled});
  registerPlatformAssistantRoutes(app,{service:createAgentWebAssistantAdapter(service),requireAuth});
  registerPlatformAgentRoutes(app,{tools,requireAuth});
 }
 function createWorker(){
  if(closing)fail('AGENT_PUBLIC_COMPOSITION_CLOSED');
  const execution=createAgentInteractionRuntime({env,pool,service:baseService,practiceService,platformTools:baseTools,...(providerAdapter?{adapter:providerAdapter}:{})});
  let started=false,starting=false,stopped=false,running=null,closed=false,closedPromise=null;
  const controller=Object.freeze({
   async start(){if(started||starting||stopped||closed)fail('AGENT_PUBLIC_WORKER_STATE_INVALID');starting=true;try{await assertReady();
    // Conservative first-start guard: retained work is reviewed, never retried here.
    try{await assertPublicConsumerStartupWindow({pool});}
    catch(error){if(error.code==='AGENT_PUBLIC_STARTUP_WORK_REVIEW_REQUIRED')fail('AGENT_PUBLIC_RETAINED_WORK_REVIEW_REQUIRED');throw error;}
    if(closed||stopped)fail('AGENT_PUBLIC_WORKER_STATE_INVALID');started=true;running=execution.worker.run();return {started:true,oldTasksRetried:false};}finally{starting=false;}
   },
   stop(){stopped=true;execution.worker.stop();},
   wait(){if(!started)fail('AGENT_PUBLIC_WORKER_STATE_INVALID');return running;},
   close(){if(closedPromise)return closedPromise;closed=true;stopped=true;execution.worker.stop();return closedPromise=(async()=>{try{await running;}finally{try{await execution.close();}finally{workers.delete(controller);}}})();},
   status(){return {started,closed};},
  });workers.add(controller);return controller;
 }
 const close=()=>closing??=(async()=>{const results=await Promise.allSettled([...workers].map(worker=>worker.close()));await ports?.close();if(results.some(result=>result.status==='rejected'))fail('AGENT_PUBLIC_WORKER_CLOSE_FAILED');})();
 return Object.freeze({agentId:config.agentId,repository,service,baseService,architecture,platformTools:tools,migrationStatus,assertReady,registerRoutes,createWorker,close});
}
export function createPublicAgentApplication({composition,platformDependencies,channelSecret}){
 if(!composition?.registerRoutes||typeof platformDependencies?.authService?.authenticateBearer!=='function')fail('AGENT_PUBLIC_APPLICATION_INPUT_REQUIRED');
 const app=createApp({...platformDependencies,migrations:{...platformDependencies.migrations,status:()=>composition.migrationStatus()}});
 app.register(async scope=>{
  // Preserve the host error handler for existing routes; scope new routes separately.
  scope.setErrorHandler((error,request,reply)=>{const status=error.statusCode>=400&&error.statusCode<600?error.statusCode:503,code=/^[A-Z][A-Z0-9_]{1,119}$/.test(error.code??'')?error.code:status===400?'SCHEMA_INVALID':'AGENT_PUBLIC_UNAVAILABLE';reply.code(status).send({error:{code,message:status<500?error.message:'小墨鱼暂时不可用。',requestId:request.id,retryable:status>=500}});});
  composition.registerRoutes(scope,{requireAuth:async request=>{request.actor=await platformDependencies.authService.authenticateBearer(request.headers.authorization);},channelSecret});
 });
 app.addHook('onReady',()=>composition.assertReady().then(()=>{}));app.addHook('onClose',()=>composition.close());return app;
}
