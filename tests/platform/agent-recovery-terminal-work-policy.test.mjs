import test from 'node:test';import assert from 'node:assert/strict';
import {WORK_QUERY_MANIFEST_SHA256,completedWorkQueryWindowSQL} from '../../scripts/agent-recovery-terminal-work-policy.mjs';
import {ENTRY_OUTBOX_SQL} from '../../scripts/agent-production-entry-window.mjs';
import {UNIFIED_INTERACTION_TOOLS,interactionToolWorkflow} from '../../apps/api/src/agent-interaction-tool-contracts.mjs';
import {normalizeWorkflowManifest,workflowManifestDigest} from '../../apps/api/src/agent-runtime-contracts.mjs';
test('recovery exception pins exactly the existing read-only work-query manifest',()=>{
 const tool=UNIFIED_INTERACTION_TOOLS.find(t=>t.name==='get_agent_work');
 assert.equal(tool.effectClass,'read-only');assert.equal(workflowManifestDigest(normalizeWorkflowManifest(interactionToolWorkflow(tool))),WORK_QUERY_MANIFEST_SHA256);
 const q=completedWorkQueryWindowSQL(ENTRY_OUTBOX_SQL);
 for(const required of ["r.workflow_key='interaction.get-agent-work'","r.workflow_version=1","c.status='succeeded'","ar.id=r.output_id","tc.effect_class='read-only'","s.attempt=1","o.attempts=0"])
  assert(q.includes(required));
 assert(!/\b(?:UPDATE|INSERT|DELETE|ALTER|DROP|GRANT|REVOKE)\b/.test(q));
 assert(q.includes(ENTRY_OUTBOX_SQL.match(/count\(\*\) FILTER\(WHERE ([\s\S]+)\)\) FROM/)[1]));
 assert.throws(()=>completedWorkQueryWindowSQL('SELECT 1'));
});
