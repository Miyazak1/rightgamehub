import{memoryFail,freezeMemory}from'./agent-memory-readonly-contracts.mjs';
import{stableHash}from'./researcher-qa-protocol/stable-json.mjs';
// Opt-in wrapper for the existing context contract. Both assembly and every
// generation/delivery revalidation require the current lifecycle revision.
export function createGovernedAgentContextService({contextService,managementService}={}){
 if(contextService?.agentId!==managementService?.agentId||typeof managementService?.contextRevision!=='function')memoryFail('AGENT_MEMORY_CONTEXT_CONFIG_REQUIRED',503);
 const read=access=>managementService.contextRevision(access);
 const finalize=(projection,revision,preferenceData)=>{const value={...projection,memoryControlRevision:revision,preferenceData};if(Number.isSafeInteger(projection.limits?.maxContextBytes)&&Buffer.byteLength(JSON.stringify(value))>projection.limits.maxContextBytes)memoryFail('AGENT_CONTEXT_BUDGET_EXCEEDED',413);return freezeMemory(value);};
 const preferences=async(access,shared=false)=>{
  if(shared)return{schemaVersion:'agent-preference-data-v1',authority:'user-stated-data-only',items:[],truncated:false};
  const data=await managementService.preferences(access),items=[];let bytes=0;
  for(const item of data.items){const projected={memoryId:item.memoryId,revision:item.revision,value:item.value,source:item.source,sourceSha256:item.sourceSha256,expiresAt:item.expiresAt};
   const size=Buffer.byteLength(JSON.stringify(projected));if(bytes+size>8000)break;bytes+=size;items.push(projected);}
  return{schemaVersion:'agent-preference-data-v1',authority:'user-stated-data-only',items,truncated:items.length<data.items.length};
 };
 return Object.freeze({agentId:contextService.agentId,
  async assemble(rawAccess){const access=structuredClone(rawAccess),before=await read(access),projection=await contextService.assemble(access),preferenceData=await preferences(access,Boolean(projection.message?.sharedSession));if(before!==await read(access))memoryFail('AGENT_CONTEXT_SOURCE_CHANGED',409);return finalize(projection,before,preferenceData);},
  async revalidate(rawAccess,rawProjection){const access=structuredClone(rawAccess),projection=structuredClone(rawProjection),before=await read(access);if(projection?.memoryControlRevision!==before)memoryFail('AGENT_CONTEXT_SOURCE_CHANGED',409);const current=await contextService.revalidate(access,projection),preferenceData=await preferences(access,Boolean(projection.message?.sharedSession));if(before!==await read(access)||stableHash(preferenceData)!==stableHash(projection.preferenceData))memoryFail('AGENT_CONTEXT_SOURCE_CHANGED',409);return finalize(current,before,preferenceData);}
 });
}
