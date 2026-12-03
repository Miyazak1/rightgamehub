import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';
import{normalizeMemoryCommand,normalizeMemoryToolCommand,MEMORY_COMMAND_WORKFLOW,MEMORY_COMMAND_TOOL}from'../../apps/api/src/agent-memory-management-contracts.mjs';
import{normalizeWorkflowManifest}from'../../apps/api/src/agent-runtime-contracts.mjs';
const proposal=()=>({schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'propose',expectedRevision:0,sourceInteractionId:randomUUID(),value:'用户明确声明'});
test('memory command cannot carry an identity, domain rewrite, implicit confirmation or ill-formed content',()=>{
 assert.deepEqual(normalizeMemoryCommand(proposal()).operation,'propose');
 const confirm={schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'confirm',memoryId:randomUUID(),expectedRevision:1};
 assert.equal(normalizeMemoryCommand(confirm).operation,'confirm');assert.throws(()=>normalizeMemoryToolCommand(confirm),{code:'AGENT_MEMORY_CONFIRMATION_CONTROL_REQUIRED'});
 for(const extra of[{actor:{role:'admin'}},{origin:{channel:'web'}},{agentId:randomUUID()},{grant:true},{value:'bad\0text'},{value:'\uD800'},{value:'x'.repeat(2001)},{expiresAt:'bad-date'},{expiresAt:Date.now()},{memoryId:randomUUID()},{expectedRevision:1}])assert.throws(()=>normalizeMemoryCommand({...proposal(),...extra}));
});
test('domain recall suppression is versioned and cannot be confused with preference editing',()=>{
 const command={schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',expectedRevision:0,reference:{kind:'conversation',interactionId:randomUUID(),part:'request'}};
 assert.equal(normalizeMemoryCommand(command).operation,'forget');
 for(const extra of[{operation:'correct',value:'invented'},{operation:'confirm'},{memoryId:randomUUID()},{physicalDelete:true},{expectedRevision:-1}])assert.throws(()=>normalizeMemoryCommand({...command,...extra}));
});
test('memory execution declares its own tool stage and one existing tool budget; it is never a provider stage',()=>{
 const manifest=normalizeWorkflowManifest(MEMORY_COMMAND_WORKFLOW);assert.equal(manifest.stages[0].kind,'tool');assert.equal(manifest.stages[0].capability.key,MEMORY_COMMAND_TOOL.capabilityKey);assert.equal(manifest.defaultBudget.providerCalls,0);assert.equal(manifest.defaultBudget.toolCalls,1);assert.equal(MEMORY_COMMAND_TOOL.effectClass,'idempotent-write');
});
