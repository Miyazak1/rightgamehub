import {createAgentToolGateway} from './agent-tool-gateway.mjs';
import {MEMORY_COMMAND_TOOL,normalizeMemoryToolCommand} from './agent-memory-management-contracts.mjs';
import {memoryExact,memoryFail} from './agent-memory-readonly-contracts.mjs';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';

// Explicit trusted wiring only. resolveAccess is supplied by authenticated
// admission code, never selected from the model's tool arguments.
export function createAgentMemoryCommandExecution({pool,managementService,runtimeRepository,toolRepository,policyService,resolveAccess}={}){
 if(!pool||!managementService||typeof resolveAccess!=='function')memoryFail('AGENT_MEMORY_EXECUTION_CONFIG_REQUIRED',503);
 return Object.freeze({async invoke(execution){
  const row=(await pool.query(`SELECT r.*,s.stage_key FROM agent_runs r JOIN agent_run_stages s ON s.run_id=r.id
   WHERE r.id=$1 AND s.id=$2 AND r.agent_user_id=$3 AND r.status='running' AND s.status='running'
   AND s.leased_by=$4 AND s.lease_token=$5 AND s.lease_until>now()`,[execution.runId,execution.stageId,managementService.agentId,execution.workerId,execution.leaseToken])).rows[0];
  if(!row||!memoryExact(row.input_json,['schemaVersion','command'])||row.input_json.schemaVersion!=='agent-memory-execution-v1')memoryFail('AGENT_MEMORY_EXECUTION_BINDING_INVALID',403);
  const command=normalizeMemoryToolCommand(row.input_json.command),access=await resolveAccess(Object.freeze(structuredClone(row)));
  const bound=await managementService.binding(access);
  if(stableHash(bound)!==stableHash(row.config_snapshot?.memoryBinding??null))memoryFail('AGENT_MEMORY_EXECUTION_BINDING_INVALID',403);
  const action={actionKey:'memory-command',actionKind:'tool',capabilityKey:MEMORY_COMMAND_TOOL.capabilityKey,contractVersion:1,riskLevel:MEMORY_COMMAND_TOOL.riskLevel};
  const resource={type:'agent.memory',owner:managementService.agentId,id:command.memoryId??command.sourceInteractionId??stableHash(command.reference)};
  // The existing gateway can replay durable receipts. Revalidate live authority
  // before that replay branch as well as before dispatching a new mutation.
  if((await policyService.decide({runId:row.id,stageId:execution.stageId,action,resource})).decision==='deny')memoryFail('AGENT_POLICY_DENIED',403);
  const gateway=createAgentToolGateway({runtimeRepository,toolRepository,policyService,
   adapters:{'memory.command.execute@1':async({request,signal})=>{
    signal?.throwIfAborted();if(stableHash(request)!==stableHash(command))memoryFail('AGENT_MEMORY_EXECUTION_BINDING_INVALID',403);
    const receipt=await managementService.execute(access,request);
    return{receiptId:'memory-command:'+row.id+':'+request.requestId,output:{schemaVersion:'agent-memory-tool-result-v1',receipt},usage:{toolCalls:1},responseRef:{memoryId:receipt.memoryId,revision:receipt.appliedRevision}};
   }},inputSchemas:{'memory.command.input@1':normalizeMemoryToolCommand},outputSchemas:{'memory.command.output@1':v=>{
    if(v?.schemaVersion!=='agent-memory-tool-result-v1'||v.receipt?.schemaVersion!=='agent-memory-command-receipt-v1')memoryFail('AGENT_MEMORY_TOOL_RESULT_INVALID');return v;
   }}});
  return gateway.invoke({...execution,action,
   idempotencyKey:'memory-command:'+row.id,resource,tool:{toolKey:MEMORY_COMMAND_TOOL.toolKey,contractVersion:1},request:command});
 }});
}
