import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
import {memoryFail} from './agent-memory-readonly-contracts.mjs';
import {BANTER_STYLE} from './agent-plugins/banter/contracts.mjs';
export function createPresentationContext({base,modes}){
 const bound=value=>{if(Buffer.byteLength(JSON.stringify(value))>value.limits.maxContextBytes)memoryFail('AGENT_CONTEXT_BUDGET_EXCEEDED',413);return value;};
 return Object.freeze({...base,presentationModeVersion:1,
  async assemble(access){return bound(await modes.validate(access,await base.assemble(access)));},
  async revalidate(access,projection){
   if(projection.message?.modeBinding&&(projection.presentationStyleSha256!==stableHash(BANTER_STYLE)||stableHash(projection.presentationStyle)!==stableHash(BANTER_STYLE)))memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
   const current=await modes.validate(access,await base.revalidate(access,projection));
   if(Boolean(current.presentationStyle)!==Boolean(projection.presentationStyle))memoryFail('AGENT_MODE_SOURCE_CHANGED',409);return bound(current);
  }
 });
}
