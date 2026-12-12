import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
import {SESSION_LIMITS} from './agent-shared-session-contracts.mjs';
import {memoryFail,freezeMemory} from './agent-memory-readonly-contracts.mjs';
const excerpt=(text,max)=>{const chars=Array.from(text);return{text:chars.slice(0,max).join(''),truncated:chars.length>max};};
// Extractive projection, not model-generated conclusions or a new fact store.
// Source hashes always cover the full originals, never only the visible excerpt.
export function buildConversationSummary({scopeKey,revision,sources,expiresAt,shared}){
 const older=sources.slice(0,Math.max(0,sources.length-SESSION_LIMITS.recentTurns)),recent=sources.slice(-SESSION_LIMITS.recentTurns);
 const project=(r,max)=>({interactionId:r.id,author:r.actor_ref,createdAt:r.createdAt,source:r.source,
  request:excerpt(r.request,max),reply:excerpt(r.reply,max),replyObservation:'generated-result-delivery-not-asserted'});
 let oldLimit=80,recentLimit=240;
 const value={schemaVersion:'agent-conversation-data-v1',authority:'source-data-only',scope:shared?'shared-topic':'private-conversation',
  scopeKey,revision,expiresAt,summary:{algorithm:'source-excerpts-v1',items:older.map(r=>project(r,80)),sourceCount:older.length,providerCalls:0},
  recent:recent.map(r=>project(r,240)),sourceCount:sources.length,limits:{maxTurns:SESSION_LIMITS.maxTurns,maxAgeSeconds:SESSION_LIMITS.maxAgeSeconds}};
 value.fingerprint=stableHash(value);value.summaryRef=stableHash({algorithm:value.summary.algorithm,scopeKey,fingerprint:value.fingerprint});
 while(Buffer.byteLength(JSON.stringify(value))>SESSION_LIMITS.summaryBytes&&(oldLimit||recentLimit)){
  oldLimit=Math.floor(oldLimit/2);recentLimit=Math.floor(recentLimit/2);
  value.summary.items=older.map(r=>project(r,oldLimit));value.recent=recent.map(r=>project(r,recentLimit));
 }
 delete value.fingerprint;delete value.summaryRef;value.fingerprint=stableHash(value);value.summaryRef=stableHash({algorithm:value.summary.algorithm,scopeKey,fingerprint:value.fingerprint});
 if(Buffer.byteLength(JSON.stringify(value))>SESSION_LIMITS.summaryBytes)memoryFail('AGENT_SESSION_CONTEXT_BUDGET_EXCEEDED',413);
 return freezeMemory(value);
}
