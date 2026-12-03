import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
import {memoryFail,freezeMemory} from './agent-memory-readonly-contracts.mjs';
export function createCommonConversationContext({base,projections,withAuthorizationSnapshot=action=>action()}){
 const finish=(value,data)=>{
  if(data.scope==='shared-topic'&&value.quote?.state==='resolved'){
   const sources=[...data.summary.items,...data.recent];
   if(value.quote.reference?.part==='task-reply'||!sources.some(x=>x.interactionId===value.quote.reference?.interactionId))memoryFail('AGENT_SESSION_QUOTE_UNAVAILABLE',403);
  }
  const out={...value,conversationData:data,conversationDataSha256:stableHash(data)};
  if(Buffer.byteLength(JSON.stringify(out))>value.limits.maxContextBytes)memoryFail('AGENT_CONTEXT_BUDGET_EXCEEDED',413);
  return freezeMemory(out);
 };
 return Object.freeze({agentId:base.agentId,sharedSessionVersion:1,sharedQuoteVersion:projections.sharedQuoteVersion,
  async assemble(access){return withAuthorizationSnapshot(async()=>{const value=await base.assemble(access),data=await projections.project(access,{materialize:true});await base.revalidate(access,value);return finish(value,data);});},
  async revalidate(access,projection){return withAuthorizationSnapshot(async()=>{
   if(stableHash(projection?.conversationData)!==projection?.conversationDataSha256)memoryFail('AGENT_SESSION_SOURCE_CHANGED',409);
   const value=await base.revalidate(access,projection),data=await projections.project(access);
   if(stableHash(data)!==projection.conversationDataSha256)memoryFail('AGENT_SESSION_SOURCE_CHANGED',409);
   return finish(value,data);});
  }
 });
}
