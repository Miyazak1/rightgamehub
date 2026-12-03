import{memoryFail}from'./agent-memory-readonly-contracts.mjs';
import{interactionUuid}from'./agent-interaction-contracts.mjs';
// Query selects an existing scope, never supplies actor, origin or authority.
export function createAgentMemoryWebAccess({pool,agentId}){
 return async req=>{
  const q=req.query??{};
  if(Object.keys(q).some(k=>!['scope','interactionId','agentId'].includes(k))||!req.actor?.userId)memoryFail('AGENT_MEMORY_ACCESS_INVALID',403);
  if(q.agentId!==undefined&&q.agentId!==agentId)memoryFail('AGENT_MEMORY_NOT_FOUND',404);
  if(q.scope==='operator'){
   if(q.interactionId!==undefined)memoryFail('AGENT_MEMORY_ACCESS_INVALID');
   return{actor:{userId:req.actor.userId,profile:req.actor.profile}};
  }
  if(q.scope!=='conversation'||!interactionUuid(q.interactionId))memoryFail('AGENT_MEMORY_ACCESS_INVALID');
  const row=(await pool.query("SELECT origin_json,actor_ref FROM agent_interactions WHERE id=$1 AND agent_user_id=$2 AND channel='web' AND kind='message'",[q.interactionId,agentId])).rows[0];
  if(!row||row.actor_ref!==req.actor.userId||row.origin_json.platformUserId!==req.actor.userId)memoryFail('AGENT_MEMORY_NOT_FOUND',404);
  return{origin:row.origin_json,interactionId:q.interactionId};
 };
}
