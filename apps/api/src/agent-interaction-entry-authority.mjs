import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
import {normalizeWorkflowManifest} from './agent-runtime-contracts.mjs';
import {UNIFIED_INTERACTION_TOOLS, interactionToolWorkflow} from './agent-interaction-tool-contracts.mjs';

// A domain admission is not an Agent capability grant. Only this process-local
// handle can attest an existing, live actor/channel entry. JSON from a model,
// an HTTP caller, a run config or a stored snapshot cannot manufacture one.
const handles = new WeakMap();
const fail = () => { throw Object.assign(Error('AGENT_INTERACTION_ENTRY_AUTHORITY_DENIED'), {code:'AGENT_INTERACTION_ENTRY_AUTHORITY_DENIED'}); };
const findTool = key => UNIFIED_INTERACTION_TOOLS.find(t => t.toolKey === key);
export const INTERACTION_ENTRY_AUTHORITY_VERSION = 'existing-domain-entry-v1';

function stampFor(run, manifest) {
  const tool = findTool(run.workflowKey);
  if (!tool || run.workflowVersion !== 1 || stableHash(normalizeWorkflowManifest(manifest)) !== stableHash(normalizeWorkflowManifest(interactionToolWorkflow(tool)))
    || run.input?.name !== tool.name || run.input?.schemaVersion !== 'interaction-tool-input-v1'
    || stableHash(run.budget) !== stableHash(interactionToolWorkflow(tool).defaultBudget)) fail();
  return {type:INTERACTION_ENTRY_AUTHORITY_VERSION, agentUserId:run.agentUserId, runId:run.id,
    toolKey:tool.toolKey, contractVersion:1, manifestSha256:stableHash(normalizeWorkflowManifest(manifest)),
    triggerKind:run.triggerKind,triggerRef:run.triggerRef??null,idempotencyKey:run.idempotencyKey,
    inputSha256:stableHash(run.input), configSha256:stableHash(run.config),
    bindingSha256:stableHash(run.input.binding), budgetSha256:stableHash(run.budget)};
}

async function hasExplicitGrant(client, agentId, key) {
  // Any previous explicit assignment (including revoked, expired, or inactive)
  // keeps its original grant path. Delegation must never bypass its restriction.
  return Boolean((await client.query('SELECT 1 FROM agent_capability_grants WHERE agent_user_id=$1 AND capability_key=$2 AND contract_version=1 LIMIT 1', [agentId,key])).rows[0]);
}

export async function createInteractionEntryAuthority({pool, run, authorize}) {
  if (typeof authorize !== 'function') fail();
  const tool = findTool(run.workflowKey); if (!tool) fail();
  await authorize();
  if (await hasExplicitGrant(pool, run.agentUserId, tool.toolKey)) return null;
  const stamp = stampFor(run, interactionToolWorkflow(tool)), handle = Object.freeze({});
  handles.set(handle, {pool, stamp, authorize});
  return handle;
}

export async function freezeInteractionEntryAuthority({handle, pool, client, run, manifest}) {
  if (!handle) return null;
  const entry = handles.get(handle);
  if (!entry || entry.pool !== pool || stableHash(entry.stamp) !== stableHash(stampFor(run,manifest))
    || await hasExplicitGrant(client,run.agentUserId,run.workflowKey)) fail();
  return structuredClone(entry.stamp);
}

export async function inspectInteractionEntryAuthority({handle, pool, row, action, resource}) {
  if (!handle || !row.capability_snapshot?.entryAuthority) return null;
  const entry = handles.get(handle), tool = findTool(row.workflow_key);
  if (!entry || entry.pool !== pool || !tool) fail();
  const run = {id:row.id,agentUserId:row.agent_user_id,workflowKey:row.workflow_key,workflowVersion:row.workflow_version,
    triggerKind:row.trigger_kind,triggerRef:row.trigger_ref,idempotencyKey:row.idempotency_key,
    input:row.input_json,config:row.config_snapshot,budget:row.budget_json};
  const stamp = stampFor(run,row.manifest_json);
  if (stableHash(entry.stamp) !== stableHash(stamp) || stableHash(row.capability_snapshot.entryAuthority) !== stableHash(stamp)
    || action.capabilityKey !== tool.capabilityKey || action.contractVersion !== 1 || action.riskLevel !== tool.riskLevel
    || action.actionKind !== 'tool' || action.actionKey !== 'invoke'
    || resource.type !== 'agent.interaction.tool' || resource.owner !== row.agent_user_id || resource.id !== stamp.bindingSha256
    || await hasExplicitGrant(pool,row.agent_user_id,tool.toolKey)) fail();
  await entry.authorize();
  return structuredClone(stamp);
}
