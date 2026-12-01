import {memoryFail} from './agent-memory-readonly-contracts.mjs';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
// The immutable task.parent_id -> message.run_id -> frozen context chain is
// the authority. No model-supplied session ID or copied parent grant is used.
export function createConversationTaskContextGuard({repository,contextService,agentId,enabled}){
 return Object.freeze({async validate(task){
  if(!task?.parent_id)return null;
  const parent=await repository.get(task.parent_id);if(parent?.input_json.messageV2?.conversationProjectionVersion!==1&&!parent?.input_json.messageV2?.sharedSession)return null;
  if(!enabled||!contextService?.sharedSessionVersion)memoryFail('AGENT_SESSION_EXECUTOR_REQUIRED',409);
  if(parent.kind!=='message'||parent.agent_user_id!==agentId||task.agent_user_id!==agentId||parent.channel!==task.channel||parent.actor_ref!==task.actor_ref||parent.conversation_ref!==task.conversation_ref)memoryFail('AGENT_SESSION_SOURCE_INVALID',403);
  const run=parent.run_id?(await repository.pool.query("SELECT id,input_json FROM agent_runs WHERE id=$1 AND agent_user_id=$2 AND workflow_key='agent.conversation.turn' AND workflow_version=4 AND status IN ('running','succeeded')",[parent.run_id,agentId])).rows[0]:null;
  const snapshot=run?.input_json.contextV2;
  if(run?.input_json.interactionId!==parent.id||!snapshot?.conversationDataSha256||stableHash(snapshot.message?.sharedSession??null)!==stableHash(parent.input_json.messageV2.sharedSession??null))memoryFail('AGENT_SESSION_PARENT_CONTEXT_REQUIRED',409);
  await contextService.revalidate({origin:parent.origin_json,interactionId:parent.id},snapshot);
  return{schemaVersion:'agent-conversation-task-source-v1',parentInteractionId:parent.id,parentRunId:run.id,scope:snapshot.conversationData.scope,sessionId:snapshot.message.sharedSession?.sessionId??null,contextSha256:snapshot.conversationDataSha256};
 }});
}
export function guardConversationTaskCore(core,validate){
 const around=port=>Object.freeze({...port,async invoke(input){await validate();const receipt=await port.invoke(input);await validate();return receipt;}});
 return Object.freeze({...core,toolGateway:around(core.toolGateway),providerGateway:around(core.providerGateway),policyService:{async decide(input){const authority=await validate(),decision=await core.policyService.decide(input);return{...decision,conversationContextAuthority:authority};}}});
}
