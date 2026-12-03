import{randomUUID}from'node:crypto';
import{interactionId,interactionUuid}from'./agent-interaction-contracts.mjs';
import{stableHash}from'./researcher-qa-protocol/stable-json.mjs';
import{createAgentToolGateway}from'./agent-tool-gateway.mjs';
import{createAgentRuntimeWorker}from'./agent-runtime-worker.mjs';

const fail=(code,{uncertain=false}={})=>{throw Object.assign(Error(code),{code,uncertain,statusCode:code.includes('BUDGET')?429:code.endsWith('REQUEST_CONFLICT')||uncertain?409:403});};
import{UNIFIED_INTERACTION_TOOLS,interactionToolWorkflow}from'./agent-interaction-tool-contracts.mjs';
export{UNIFIED_INTERACTION_TOOLS,interactionToolWorkflow}from'./agent-interaction-tool-contracts.mjs';
import{createInteractionEntryAuthority}from'./agent-interaction-entry-authority.mjs';
// Explicit catalog registration never creates grants or changes policy/budgets.
export async function registerUnifiedInteractionTools({runtimeRepository,toolRepository,actorUserId}){
 for(const tool of UNIFIED_INTERACTION_TOOLS){await toolRepository.registerTool(tool);const w=interactionToolWorkflow(tool),r=await runtimeRepository.registerWorkflow({actorUserId,manifest:w,status:'draft'});if(r.status==='draft')await runtimeRepository.activateWorkflow(w.workflowKey,1);}
 return{tools:UNIFIED_INTERACTION_TOOLS.length,grantsChanged:false,paperEnabled:false};
}
// All eight compatibility names use real leased tool stages. A conversation can
// create four child units, keyed by parent/ordinal (not model-selected name).
// Each unit spends one tool call in the existing monthly/run ledgers; its
// provider-only parent is never charged for the same operation a second time.
export function createUnifiedAgentToolInvocation({pool,agentId,runtimeRepository,toolRepository,policyService,resolveBinding}={}){
 if(!pool||!interactionUuid(agentId)||typeof resolveBinding!=='function')fail('AGENT_UNIFIED_TOOL_CONFIG_REQUIRED');
 return Object.freeze({async invoke({binding,parent=null,requestId,ordinal=1,name,args={},signal}){
  const tool=UNIFIED_INTERACTION_TOOLS.find(t=>t.name===name);
  if(!tool||!interactionUuid(requestId)||!Number.isInteger(ordinal)||ordinal<1||ordinal>4||(!parent&&ordinal!==1))fail('AGENT_UNIFIED_TOOL_INPUT_INVALID');
  binding=structuredClone(binding);args=structuredClone(args);parent=parent?structuredClone(parent):null;
  const authorize=async()=>{
   signal?.throwIfAborted();
   if(parent){const r=(await pool.query(`SELECT r.input_json FROM agent_runs r JOIN agent_run_stages s ON s.run_id=r.id WHERE r.id=$1 AND s.id=$2 AND r.agent_user_id=$3 AND r.workflow_key='agent.conversation.turn' AND r.status='running' AND s.status='running' AND s.kind='provider' AND s.leased_by=$4 AND s.lease_token=$5 AND s.lease_until>now()`,[parent.runId,parent.stageId,agentId,parent.workerId,parent.leaseToken])).rows[0];
    if(!r||binding.kind!=='interaction'||r.input_json.interactionId!==binding.interactionId||requestId!==binding.interactionId)fail('AGENT_UNIFIED_TOOL_PARENT_INVALID');}
   const port=await resolveBinding(structuredClone(binding));if(!port||port.agentId!==agentId||typeof port.execute!=='function'||!port.descriptions?.some(d=>d.name===name))fail('AGENT_UNIFIED_TOOL_SCOPE_DENIED');if(typeof port.authorizeTool!=='function')fail('AGENT_UNIFIED_TOOL_SCOPE_DENIED');try{await port.authorizeTool(name,args);}catch(error){if(error.code==='AGENT_INTERACTION_INVOKE_DENIED')fail(error.code);throw error;}return port;
  };
  await authorize();
  const id=interactionId([agentId,parent?.runId??stableHash(binding),requestId,'tool-unit',String(ordinal)]),workflow=interactionToolWorkflow(tool);
  const previous=(await pool.query('SELECT workflow_key,input_json FROM agent_runs WHERE id=$1',[id])).rows[0];
  if(previous&&(previous.workflow_key!==workflow.workflowKey||stableHash(previous.input_json)!==stableHash({schemaVersion:'interaction-tool-input-v1',binding,name,args})))fail('AGENT_UNIFIED_TOOL_REQUEST_CONFLICT');
  const runRequest={id,agentUserId:agentId,workflowKey:workflow.workflowKey,workflowVersion:1,triggerKind:'manual',triggerRef:parent?'conversation:'+parent.runId:'authenticated-tool:'+requestId,idempotencyKey:'tool-unit:'+id,input:{schemaVersion:'interaction-tool-input-v1',binding,name,args},config:{parentRunId:parent?.runId??null,requestId,ordinal},budget:workflow.defaultBudget};
  const entryAuthority=await createInteractionEntryAuthority({pool,run:runRequest,authorize});
  const entryPolicy={decide:request=>policyService.decide({...request,entryAuthority})};
  try{await runtimeRepository.createRun({...runRequest,entryAuthority});}
  catch(error){if(['AGENT_RUNTIME_CAPABILITY_MISSING','AGENT_RUNTIME_AGENT_INACTIVE'].includes(error.code))fail(error.code);if(error.code==='23505')fail('AGENT_UNIFIED_TOOL_REQUEST_CONFLICT');throw error;}
  const action={actionKey:'invoke',actionKind:'tool',capabilityKey:tool.capabilityKey,contractVersion:1,riskLevel:tool.riskLevel},resource={type:'agent.interaction.tool',owner:agentId,id:stableHash(binding)};
  const gateway=createAgentToolGateway({runtimeRepository,toolRepository,policyService:entryPolicy,adapters:{[tool.toolKey+'@1']:async({request,signal:executionSignal})=>{
   const port=await authorize();executionSignal?.throwIfAborted();
   if(stableHash(request)!==stableHash(args))fail('AGENT_UNIFIED_TOOL_INPUT_CHANGED');
   // Match the historical HTTP JSON projection (notably PostgreSQL Dates).
   let result;try{result=await port.execute(name,request);}catch(error){
    // This exact domain error is raised before attachTask. Preserve the old
    // authorization reply; it is a known rejection, not a lost acknowledgement.
    if(error.code==='AGENT_INTERACTION_INVOKE_DENIED')error.notDispatched=true;throw error;
   }
   const output=JSON.parse(JSON.stringify(result));await authorize();return{receiptId:'interaction-tool:'+id,output,usage:{toolCalls:1},responseRef:{interactionId:binding.interactionId??null}};
  }},inputSchemas:{'interaction.tool.input@1':v=>v},outputSchemas:{'interaction.tool.output@1':v=>{if(!v||typeof v!=='object'||v.name!==name)fail('AGENT_UNIFIED_TOOL_OUTPUT_INVALID');return v;}}});
  const existing=async()=>(await pool.query(`SELECT c.status,a.content_json AS output FROM agent_tool_calls c JOIN agent_run_actions x ON x.id=c.action_id JOIN agent_tool_artifacts a ON a.tool_call_id=c.id WHERE x.run_id=$1 AND x.action_key='invoke'`,[id])).rows[0];
  const run=(await pool.query('SELECT status,error_code FROM agent_runs WHERE id=$1',[id])).rows[0];
  if(run.status==='succeeded'){
   // Live grant and domain authority are checked even when replaying a receipt.
   await toolRepository.resolveTool(tool);
   const stage=(await pool.query("SELECT id FROM agent_run_stages WHERE run_id=$1 AND stage_key='execute'",[id])).rows[0];
   if(!stage||(await entryPolicy.decide({runId:id,stageId:stage.id,action,resource,receiptReplay:true})).decision!=='allow')fail('AGENT_POLICY_DENIED');await authorize();const replay=await existing();if(replay?.status!=='succeeded')fail('AGENT_UNIFIED_TOOL_RECEIPT_MISSING');return replay.output;
  }
  if(run.status==='waiting')fail('AGENT_UNIFIED_TOOL_CONFIRMATION_REQUIRED');
  if(run.status==='uncertain')fail('AGENT_UNIFIED_TOOL_OUTCOME_UNCERTAIN',{uncertain:true});
  if(run.status!=='queued')fail(run.error_code??'AGENT_UNIFIED_TOOL_NO_AUTOMATIC_RETRY');
  let output;
  const worker=createAgentRuntimeWorker({repository:runtimeRepository,targetRunId:id,workerId:'tool-unit-'+id,instanceId:randomUUID(),handlers:{[workflow.workflowKey+':execute']:async(context,execution)=>{
   await authorize();const result=await gateway.invoke({runId:id,stageId:context.stage.id,workerId:execution.workerId,leaseToken:execution.leaseToken,action,idempotencyKey:'tool-unit:'+id,resource,tool,request:args,signal:execution.signal});
   if(result.status!=='succeeded')fail('AGENT_UNIFIED_TOOL_CONFIRMATION_REQUIRED');
   if((await entryPolicy.decide({runId:id,stageId:context.stage.id,action,resource})).decision!=='allow')fail('AGENT_POLICY_DENIED');
   output=result.output;await authorize();return{outputRef:{callId:result.callId},runOutput:{type:'agent.interaction.tool',id:result.artifactId}};
  }},signal,leaseSeconds:45,heartbeatSeconds:10});
  try{const outcome=await worker.runOnce();if(outcome.status!=='completed'){const failed=(await pool.query('SELECT status,error_code FROM agent_runs WHERE id=$1',[id])).rows[0];if(failed?.status==='uncertain')fail('AGENT_UNIFIED_TOOL_OUTCOME_UNCERTAIN',{uncertain:true});fail(failed?.status==='waiting'?'AGENT_UNIFIED_TOOL_CONFIRMATION_REQUIRED':failed?.error_code??'AGENT_UNIFIED_TOOL_NO_AUTOMATIC_RETRY');}}finally{await worker.stop();}
  await authorize();return output;
 }});
}
