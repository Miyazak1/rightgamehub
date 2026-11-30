import{randomUUID}from'node:crypto';
import{createAgentMemoryReadOnlyService}from'./agent-memory-readonly.mjs';
import{createAgentMemoryManagementService}from'./agent-memory-management-service.mjs';
import{createAgentContextService}from'./agent-context-service.mjs';
import{createGovernedAgentContextService}from'./agent-memory-governed-context.mjs';
import{createUnifiedAgentToolInvocation,registerUnifiedInteractionTools}from'./agent-unified-tool-invocation.mjs';
import{createAgentMemoryWebAccess}from'./agent-memory-web-access.mjs';
import{registerAgentMemoryManagementRoutes}from'./agent-memory-management-routes.mjs';
import{AGENT_GOVERNED_CONVERSATION_WORKFLOW}from'./agent-context-conversation.mjs';
import{createAgentConversationExecutor}from'./agent-interaction-conversation.mjs';
import{PostgresAgentToolGatewayRepository}from'./agent-tool-gateway-repository.mjs';
import{createAgentChannelMessageService}from'./agent-channel-message-service.mjs';
import{registerAgentInteractionRoutes,createAgentWebAssistantAdapter}from'./agent-interaction-routes.mjs';
import{registerAgentChannelMessageRoutes}from'./agent-channel-message-routes.mjs';
import{registerPlatformAssistantRoutes}from'./platform-assistant.mjs';
import{registerPlatformAgentRoutes}from'./platform-agent-tools.mjs';
const fail=()=>{throw Object.assign(Error('AGENT_UNIFIED_TOOL_SCOPE_DENIED'),{code:'AGENT_UNIFIED_TOOL_SCOPE_DENIED'});};
// One explicit assembly point; production startup remains unchanged. Existing
// domain repositories stay authoritative, and no grants/settings are created.
export function createUnifiedAgentArchitecture({pool,repository,service,ports,practiceService,platformTools,clock}){
 ports={...ports,toolRepository:ports.toolRepository??new PostgresAgentToolGatewayRepository(pool)};
 const agentId=service.agentId,baseMemoryService=createAgentMemoryReadOnlyService({pool,interactionService:service,clock});
 const memory=createAgentMemoryManagementService({pool,interactionService:service,baseMemoryService,clock});
 const context=createGovernedAgentContextService({contextService:createAgentContextService({pool,repository,interactionService:service,memoryService:memory.governedMemoryService,clock}),managementService:memory});
 const tools=createUnifiedAgentToolInvocation({pool,agentId,...ports,resolveBinding:async binding=>{
  if(binding.kind==='interaction'&&Object.keys(binding).length===2){const row=await repository.get(binding.interactionId);if(!row||row.agent_user_id!==agentId||row.kind!=='message')fail();const {principal}=await service.authorize(row.origin_json);const raw=await service.tools(row,{platformTools,actor:principal.actor});return{agentId,descriptions:raw.descriptions,execute:(name,args)=>raw.execute(principal.actor,name,args)};}
  if(binding.kind==='web'&&Object.keys(binding).length===2){const actor=(await pool.query("SELECT id AS \"userId\",jsonb_build_object('role',role) AS profile FROM users WHERE id=$1 AND status='active'",[binding.userId])).rows[0];if(!actor||!platformTools)fail();return{agentId,descriptions:platformTools.descriptions,execute:(name,args)=>platformTools.execute(actor,name,args)};}
  fail();
 }});
 const guardedInteractions={...service,async status(origin,id){
  const receipt=await service.status(origin,id),row=await repository.get(id);
  if(row?.kind==='message'&&row.run_id&&['completed','failed','needs-review'].includes(receipt.state)){
   const run=(await pool.query('SELECT workflow_version,input_json FROM agent_runs WHERE id=$1 AND agent_user_id=$2',[row.run_id,agentId])).rows[0];
   if(run?.workflow_version===4)await context.revalidate({origin:row.origin_json,interactionId:id},run.input_json.contextV2);
  }
  return receipt;
 }};
 const channelService=createAgentChannelMessageService({repository,interactionService:guardedInteractions,contextService:context});
 const controlledPlatformTools={descriptions:platformTools?.descriptions??[],execute:(actor,name,args,execution={})=>tools.invoke({binding:{kind:'web',userId:actor.userId},requestId:execution.requestId??randomUUID(),name,args,signal:execution.signal})};
 const registerMemory=(app,requireAuth)=>registerAgentMemoryManagementRoutes(app,{service:memory,requireAuth,resolveAccess:createAgentMemoryWebAccess({pool,agentId})});
 return Object.freeze({memory,context,tools,guardedInteractions,channelService,
  conversation:createAgentConversationExecutor({repository,service,ports,practiceService,platformTools,contextMode:'unified',contextService:context,toolInvocationService:tools}),
  // Existing HTTP tool and legacy assistant factories can receive this facade.
  platformTools:controlledPlatformTools,
  registerRoutes(app,{requireAuth}){registerMemory(app,requireAuth);},
  registerCompatibilityRoutes(app,{requireAuth,channelSecret}){
   registerMemory(app,requireAuth);registerAgentInteractionRoutes(app,{service:guardedInteractions,requireAuth,channelSecret});
   registerAgentChannelMessageRoutes(app,{service:channelService,requireAuth,channelSecret});
   registerPlatformAssistantRoutes(app,{service:createAgentWebAssistantAdapter(guardedInteractions),requireAuth});
   registerPlatformAgentRoutes(app,{tools:controlledPlatformTools,requireAuth});
  },
  async registerCatalog(actorUserId){await registerUnifiedInteractionTools({...ports,actorUserId});const w=AGENT_GOVERNED_CONVERSATION_WORKFLOW,r=await ports.runtimeRepository.registerWorkflow({actorUserId,manifest:w,status:'draft'});if(r.status==='draft')await ports.runtimeRepository.activateWorkflow(w.workflowKey,w.workflowVersion);return{grantsChanged:false,budgetsChanged:false,paperEnabled:false};}
 });
}
