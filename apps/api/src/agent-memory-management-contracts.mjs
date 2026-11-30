import {interactionUuid} from './agent-interaction-contracts.mjs';
import {memoryExact,memoryFail,normalizeMemoryReference} from './agent-memory-readonly-contracts.mjs';
import {isDatabaseJson} from './text-boundaries.mjs';
export function normalizeMemoryCommand(raw){
 if(!memoryExact(raw,['schemaVersion','requestId','operation','memoryId','reference','expectedRevision','sourceInteractionId','value','expiresAt'])
  ||raw.schemaVersion!=='agent-memory-command-v1'||!interactionUuid(raw.requestId)||!['propose','correct','confirm','revoke','forget'].includes(raw.operation)
  ||!Number.isSafeInteger(raw.expectedRevision)||raw.expectedRevision<0||!isDatabaseJson(raw))memoryFail('AGENT_MEMORY_COMMAND_INVALID');
 const c=structuredClone(raw),preference=['propose','correct'].includes(c.operation);
 if(preference){
  if(c.reference!==undefined||!interactionUuid(c.sourceInteractionId)||typeof c.value!=='string'||!c.value.trim()||Buffer.byteLength(c.value)>2000)memoryFail('AGENT_MEMORY_COMMAND_INVALID');
  if(c.operation==='propose'?(c.memoryId!==undefined||c.expectedRevision!==0):(!interactionUuid(c.memoryId)||c.expectedRevision<1))memoryFail('AGENT_MEMORY_COMMAND_INVALID');
  if(c.expiresAt!==undefined&&c.expiresAt!==null){if(typeof c.expiresAt!=='string'||!Number.isFinite(Date.parse(c.expiresAt))||new Date(c.expiresAt).toISOString()!==c.expiresAt)memoryFail('AGENT_MEMORY_EXPIRY_INVALID');}
 }else{
  if(c.value!==undefined||c.sourceInteractionId!==undefined||c.expiresAt!==undefined)memoryFail('AGENT_MEMORY_COMMAND_INVALID');
  if((c.memoryId!==undefined)===(c.reference!==undefined))memoryFail('AGENT_MEMORY_COMMAND_INVALID');
  if(c.memoryId!==undefined){if(!interactionUuid(c.memoryId)||c.expectedRevision<1)memoryFail('AGENT_MEMORY_COMMAND_INVALID');}
  else{c.reference=normalizeMemoryReference(c.reference,c.reference?.kind);if(c.operation==='confirm')memoryFail('AGENT_MEMORY_COMMAND_INVALID');}
 }
 return c;
}
export function normalizeMemoryToolCommand(raw){
 const command=normalizeMemoryCommand(raw);
 // A model can propose a preference, never confirm its own proposal. The
 // authenticated management/control flow owns that explicit user action.
 if(command.operation==='confirm')memoryFail('AGENT_MEMORY_CONFIRMATION_CONTROL_REQUIRED',403);
 return command;
}
export const MEMORY_COMMAND_TOOL=Object.freeze({toolKey:'memory.command.execute',contractVersion:1,status:'active',capabilityKey:'memory.manage',riskLevel:'L2',executionClass:'in-process',effectClass:'idempotent-write',inputSchema:{key:'memory.command.input',version:1},outputSchema:{key:'memory.command.output',version:1},networkPolicy:{allowedOrigins:[]},filesystemPolicy:{read:false,write:false},timeoutSeconds:15,outputLimitBytes:16000});
export const MEMORY_COMMAND_WORKFLOW=Object.freeze({schemaVersion:'agent-workflow-v1',workflowKey:'agent.memory.command',workflowVersion:1,inputSchema:'agent-memory-execution-v1',outputSchema:'agent-memory-result-v1',requiredCapabilities:[{key:'memory.manage',version:1}],defaultBudget:{providerCalls:0,toolCalls:1,inputTokens:0,outputTokens:0,wallClockSeconds:30},stages:[{key:'manage',kind:'tool',dependsOn:[],maxAttempts:1,timeoutSeconds:15,capability:{key:'memory.manage',version:1},idempotencyMode:'key'}]});
