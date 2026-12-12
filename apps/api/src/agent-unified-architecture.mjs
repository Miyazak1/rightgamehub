import{createAgentSharedSessionService}from'./agent-shared-session-service.mjs';
import{createAgentConversationProjectionService}from'./agent-conversation-projection-service.mjs';
import{createCommonConversationContext}from'./agent-common-conversation-context.mjs';
import{createSharedSessionControl}from'./agent-shared-session-control.mjs';
import{registerSharedSessionRoutes}from'./agent-shared-session-routes.mjs';
import{createConversationTaskContextGuard}from'./agent-conversation-task-context.mjs';
import{randomUUID}from'node:crypto';
import{createAgentMemoryReadOnlyService}from'./agent-memory-readonly.mjs';
import{createAgentMemoryManagementService}from'./agent-memory-management-service.mjs';
import{createAgentContextService}from'./agent-context-service.mjs';
import{createGovernedAgentContextService}from'./agent-memory-governed-context.mjs';
import{createUnifiedAgentToolInvocation,registerUnifiedInteractionTools,UNIFIED_INTERACTION_TOOLS}from'./agent-unified-tool-invocation.mjs';
import{createAgentMemoryWebAccess}from'./agent-memory-web-access.mjs';
import{registerAgentMemoryManagementRoutes}from'./agent-memory-management-routes.mjs';
import{AGENT_GOVERNED_CONVERSATION_WORKFLOW,AGENT_CONTEXT_CONVERSATION_WORKFLOW}from'./agent-context-conversation.mjs';
import{createAgentConversationExecutor}from'./agent-interaction-conversation.mjs';
import{PostgresAgentToolGatewayRepository}from'./agent-tool-gateway-repository.mjs';
import{createAgentChannelMessageService}from'./agent-channel-message-service.mjs';
import{registerAgentInteractionRoutes,createAgentWebAssistantAdapter}from'./agent-interaction-routes.mjs';
import{registerAgentChannelMessageRoutes}from'./agent-channel-message-routes.mjs';
import{registerPlatformAssistantRoutes}from'./platform-assistant.mjs';
import{registerPlatformAgentRoutes}from'./platform-agent-tools.mjs';
import{createMemoryChatControl}from'./agent-memory-chat-control.mjs';
import{createAgentMessageIngressV2}from'./agent-message-envelope.mjs';
import{normalizeInteractionInput,normalizeInteractionOrigin,interactionFail}from'./agent-interaction-contracts.mjs';
import{BANTER_PLUGIN,parseBanterControl}from'./agent-plugins/banter/contracts.mjs';
import{createPresentationContext}from'./agent-presentation-context.mjs';
import{AGENT_BANTER_CONVERSATION_WORKFLOW}from'./agent-context-conversation.mjs';
const fail=()=>{throw Object.assign(Error('AGENT_UNIFIED_TOOL_SCOPE_DENIED'),{code:'AGENT_UNIFIED_TOOL_SCOPE_DENIED'});};
const toolsRequiredWorkflows=()=>UNIFIED_INTERACTION_TOOLS.map(t=>({key:t.toolKey,version:1}));
// One explicit assembly point, selected only by the server's opt-in switch.
// Domain repositories stay authoritative; constructing it grants no authority.
export function createUnifiedAgentArchitecture({pool,repository,service,ports,practiceService,platformTools,clock,memoryControls=false,compatibility=false,sharedSessionsEnabled=false,summariesEnabled=false,banterEnabled=false}){
 ports={...ports,toolRepository:ports.toolRepository??new PostgresAgentToolGatewayRepository(pool)};
 const agentId=service.agentId,baseMemoryService=createAgentMemoryReadOnlyService({pool,interactionService:service,clock});
 const memory=createAgentMemoryManagementService({pool,interactionService:service,baseMemoryService,clock});
 const memoryControl=memoryControls?createMemoryChatControl({memory}):null;
 const sessions=sharedSessionsEnabled?createAgentSharedSessionService({pool,interactionService:service,memory,clock,additionalControl:banterEnabled?parseBanterControl:()=>false}):null;
 if(banterEnabled&&(!sessions||!summariesEnabled||compatibility))interactionFail('AGENT_MODE_COMMON_SERVICES_REQUIRED',503);
 const modes=banterEnabled?service.pluginHost.bindPresentation(BANTER_PLUGIN,{pool,interactionService:service,sessions,clock}):null;
 const projections=(sharedSessionsEnabled||summariesEnabled)?createAgentConversationProjectionService({pool,interactionService:service,memory,sessions,clock,summariesEnabled}):null;
 const baseContext=createGovernedAgentContextService({contextService:createAgentContextService({pool,repository,interactionService:service,memoryService:memory.governedMemoryService,clock,sharedQuoteResolver:sessions?projections.resolveQuote:null}),managementService:memory});
 const commonContext=projections?createCommonConversationContext({base:baseContext,projections,withAuthorizationSnapshot:service.withAuthorizationSnapshot}):baseContext;
 const context=modes?createPresentationContext({base:commonContext,modes}):commonContext;
 const sessionControl=sessions?createSharedSessionControl({sessions}):null;
 const sharedTaskContext=createConversationTaskContextGuard({repository,contextService:context,agentId,enabled:Boolean(projections)});
 const tools=createUnifiedAgentToolInvocation({pool,agentId,...ports,resolveBinding:async binding=>{
  if(binding.kind==='interaction'&&Object.keys(binding).length===2){const row=await repository.get(binding.interactionId);if(!row||row.agent_user_id!==agentId||row.kind!=='message'||row.input_json.messageV2?.modeBinding)fail();if(row.input_json.messageV2?.sharedSession){if(!projections)fail();await projections.project({origin:row.origin_json,interactionId:row.id});}const {principal}=await service.authorize(row.origin_json);const raw=await service.tools(row,{platformTools,actor:principal.actor});return{agentId,descriptions:raw.descriptions,authorizeTool:(name,args)=>raw.authorizeTool(name,args),execute:(name,args)=>raw.execute(principal.actor,name,args)};}
  if(binding.kind==='web'&&Object.keys(binding).length===2){const actor=(await pool.query("SELECT id AS \"userId\",jsonb_build_object('role',role) AS profile FROM users WHERE id=$1 AND status='active'",[binding.userId])).rows[0];if(!actor||!platformTools)fail();return{agentId,descriptions:platformTools.descriptions,authorizeTool:async()=>{},execute:(name,args)=>platformTools.execute(actor,name,args)};}
  fail();
 }});
 const governedIngress=createAgentMessageIngressV2({repository,interactionService:service,sharedSessions:sessions,commonContext:Boolean(projections),modes});
 const guardedInteractions={...service,async receive(rawOrigin,rawInput){
  const origin=normalizeInteractionOrigin(rawOrigin),input=normalizeInteractionInput(rawInput);
  if(origin.channel!=='web')interactionFail('AGENT_CHANNEL_CONTEXT_EXECUTOR_REQUIRED',409);
  const admitted=await governedIngress.receive(origin,{schemaVersion:'agent-message-input-v2',...input,replyTo:null},{requiredContextVersion:2,requiredConversationVersion:compatibility?3:4});
  return this.status(origin,admitted.messageRef);
 },async status(origin,id){
  const receipt=await service.status(origin,id),row=await repository.get(id);
  if(row?.parent_id)await sharedTaskContext.validate(row);
  if(row?.input_json.messageV2?.conversationProjectionVersion===1&&!projections)interactionFail('AGENT_SESSION_EXECUTOR_REQUIRED',409);
  if((row?.input_json.messageV2?.sharedSession||row?.input_json.messageV2?.sharedSessionControl)&&!sessions)interactionFail('AGENT_SESSION_EXECUTOR_REQUIRED',409);
  if((row?.input_json.messageV2?.modeBinding||row?.input_json.messageV2?.banterControl)&&!modes)interactionFail('AGENT_MODE_EXECUTOR_REQUIRED',409);
  if(modes&&row?.result_json?.modeControl){await modes.validateControl(row,row.result_json);return receipt;}
  if(sessionControl&&row?.result_json?.sessionControl){await sessionControl.validate(row,row.result_json);return receipt;}
  if(sessionControl&&row?.state==='failed'&&row.input_json.messageV2?.sharedSessionControl&&!row.run_id){await sessionControl.validateFailure(row);return receipt;}
  if(memoryControl&&row?.result_json?.memoryControl){await memoryControl.validate(row,row.result_json);return receipt;}
  if(row?.kind==='message'&&row.run_id&&['completed','failed','needs-review'].includes(receipt.state)){
   const run=(await pool.query('SELECT workflow_version,input_json FROM agent_runs WHERE id=$1 AND agent_user_id=$2',[row.run_id,agentId])).rows[0];
   if([3,4,5].includes(run?.workflow_version))await context.revalidate({origin:row.origin_json,interactionId:id},run.input_json.contextV2);
  }
  return receipt;
 },async capabilities(){
  const base=await service.capabilities(),required=[{key:AGENT_GOVERNED_CONVERSATION_WORKFLOW.workflowKey,version:compatibility?3:4},...(compatibility?[]:toolsRequiredWorkflows())];
  const readiness=repository.readiness?await repository.readiness(agentId,{workflows:required}):{ready:true};
  if(modes&&!(await pool.query("SELECT to_regclass('public.agent_session_modes') IS NOT NULL AND to_regclass('public.agent_session_mode_controls') IS NOT NULL AS ready")).rows[0]?.ready)return{...base,available:false,reasonCode:'AGENT_MODE_SCHEMA_REQUIRED',naturalBanter:false};
  if(projections&&!(await pool.query("SELECT to_regclass('public.agent_shared_sessions') IS NOT NULL AND to_regclass('public.agent_conversation_summaries') IS NOT NULL AS ready")).rows[0]?.ready)return{...base,available:false,reasonCode:'AGENT_SESSION_SCHEMA_REQUIRED',sharedSessions:false,conversationSummaries:false};
  return{...base,available:base.available&&readiness.ready,reasonCode:readiness.code??base.reasonCode,architecture:compatibility?'guarded-compat-v3':'unified-v4',memoryControls:Boolean(memoryControl),sharedSessions:Boolean(sessions),conversationSummaries:Boolean(projections),naturalBanter:Boolean(modes?.available())};
 }};
 const channelService=createAgentChannelMessageService({repository,interactionService:guardedInteractions,contextService:context,memoryControl,sessionControl,sharedSessions:sessions,commonContext:Boolean(projections),requiredConversationVersion:compatibility?3:4,modes});
 const controlledPlatformTools={descriptions:platformTools?.descriptions??[],execute:(actor,name,args,execution={})=>tools.invoke({binding:{kind:'web',userId:actor.userId},requestId:execution.requestId??randomUUID(),name,args,signal:execution.signal})};
 const registerMemory=(app,requireAuth)=>{registerAgentMemoryManagementRoutes(app,{service:memory,requireAuth,resolveAccess:createAgentMemoryWebAccess({pool,agentId})});if(projections)registerSharedSessionRoutes(app,{sessions,projections,repository,requireAuth});};
 const effectivePlatformTools=compatibility?platformTools:controlledPlatformTools;
 const modelConversation=createAgentConversationExecutor({repository,service,ports,practiceService,platformTools,contextMode:'unified',contextService:context,toolInvocationService:compatibility?null:tools,compatibilityWriteGuard:compatibility});
 return Object.freeze({memory,context,tools,guardedInteractions,channelService,memoryControl,sessions,projections,sessionControl,sharedTaskContext,modes,
  conversation:async(row,options)=>{if((row.input_json.messageV2?.modeBinding||row.input_json.messageV2?.banterControl)&&!modes)interactionFail('AGENT_MODE_EXECUTOR_REQUIRED',409);if(modes){const result=await modes.execute(row);if(result){await modes.validateControl(row,result);return result;}}if((row.input_json.messageV2?.sharedSession||row.input_json.messageV2?.sharedSessionControl)&&!sessions)interactionFail('AGENT_SESSION_EXECUTOR_REQUIRED',409);if(sessionControl){const result=await sessionControl.execute(row);if(result){await sessionControl.validate(row,result);return result;}}if(memoryControl){await service.authorize(row.origin_json);const result=await memoryControl.execute(row);if(result){await memoryControl.validate(row,result);return result;}}return modelConversation(row,options);},
  // Existing HTTP tool and legacy assistant factories can receive this facade.
  platformTools:effectivePlatformTools,
  registerRoutes(app,{requireAuth}){registerMemory(app,requireAuth);},
  registerCompatibilityRoutes(app,{requireAuth,channelSecret}){
   registerMemory(app,requireAuth);registerAgentInteractionRoutes(app,{service:guardedInteractions,requireAuth,channelSecret});
   registerAgentChannelMessageRoutes(app,{service:channelService,requireAuth,channelSecret});
   registerPlatformAssistantRoutes(app,{service:createAgentWebAssistantAdapter(guardedInteractions),requireAuth});
   if(effectivePlatformTools)registerPlatformAgentRoutes(app,{tools:effectivePlatformTools,requireAuth});
  },
  async registerCatalog(actorUserId){if(!compatibility)await registerUnifiedInteractionTools({...ports,actorUserId});for(const w of[compatibility?AGENT_CONTEXT_CONVERSATION_WORKFLOW:AGENT_GOVERNED_CONVERSATION_WORKFLOW,...(modes?[AGENT_BANTER_CONVERSATION_WORKFLOW]:[])]){const r=await ports.runtimeRepository.registerWorkflow({actorUserId,manifest:w,status:'draft'});if(r.status==='draft')await ports.runtimeRepository.activateWorkflow(w.workflowKey,w.workflowVersion);}return{grantsChanged:false,budgetsChanged:false,paperEnabled:false};}
 });
}
