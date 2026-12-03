// QQ transport drill only. No source event is updated, consumed or replayed.
export const WORK_QUERY_MANIFEST_SHA256='bece37f803f0fa7c8bc4057c9aed6ac4f818987731ff62d3209ca9fadf892f57';
export const WORK_QUERY_POLICY='qq-transport-completed-get-agent-work-v1';
export const COMPLETED_WORK_QUERY_PREDICATE=`coalesce(
 o.aggregate_type='stage' AND o.event_type='stage.available' AND o.status='pending'
 AND o.attempts=0 AND o.delivered_at IS NULL AND o.lease_until IS NULL AND o.lease_token IS NULL
 AND r.workflow_key='interaction.get-agent-work' AND r.workflow_version=1
 AND r.manifest_sha256='${WORK_QUERY_MANIFEST_SHA256}'
 AND r.status='succeeded' AND r.finished_at IS NOT NULL AND r.finished_at<=now()
 AND r.output_type='agent.interaction.tool' AND r.output_id IS NOT NULL
 AND r.input_json->>'schemaVersion'='interaction-tool-input-v1' AND r.input_json->>'name'='get_agent_work'
 AND s.stage_key='execute' AND s.kind='tool' AND s.max_attempts=1 AND s.attempt=1
 AND s.status='succeeded' AND s.finished_at IS NOT NULL AND s.finished_at<=r.finished_at
 AND s.lease_until IS NULL AND s.lease_token IS NULL AND s.leased_by IS NULL AND s.attempt_started_at IS NULL
 AND o.payload_json->>'runId'=r.id::text AND o.payload_json->>'stageId'=s.id::text AND o.payload_json->>'stageKey'=s.stage_key
 AND (SELECT count(*) FROM agent_run_stages ws WHERE ws.run_id=r.id)=1
 AND (SELECT count(*) FROM agent_run_actions wa WHERE wa.run_id=r.id)=1
 AND EXISTS(SELECT 1 FROM agent_workflow_definitions w WHERE w.workflow_key=r.workflow_key AND w.workflow_version=r.workflow_version AND w.manifest_sha256=r.manifest_sha256)
 AND (r.config_snapshot->>'parentRunId' IS NULL OR EXISTS(SELECT 1 FROM agent_runs pr WHERE pr.id::text=r.config_snapshot->>'parentRunId' AND pr.agent_user_id=r.agent_user_id AND pr.status IN ('succeeded','failed','cancelled') AND pr.finished_at IS NOT NULL AND pr.finished_at<=now()))
 AND EXISTS(SELECT 1 FROM agent_run_actions a JOIN agent_tool_calls c ON c.action_id=a.id
   JOIN agent_tool_artifacts ar ON ar.action_id=a.id AND ar.tool_call_id=c.id
   JOIN agent_tool_contracts tc ON tc.tool_key=c.tool_key AND tc.contract_version=c.contract_version
   WHERE a.run_id=r.id AND a.stage_id=s.id AND a.action_key='invoke' AND a.action_kind='tool'
   AND a.capability_key=r.workflow_key AND a.contract_version=1 AND a.risk_level='L1'
   AND a.status='succeeded' AND a.finished_at IS NOT NULL AND a.finished_at<=s.finished_at
   AND c.tool_key=r.workflow_key AND c.contract_version=1 AND c.status='succeeded'
   AND c.finished_at IS NOT NULL AND c.finished_at<=s.finished_at AND c.acknowledged_at IS NOT NULL
   AND c.receipt_id='interaction-tool:'||r.id::text AND c.usage_json='{"toolCalls":1}'::jsonb
   AND tc.effect_class='read-only' AND tc.execution_class='in-process' AND tc.risk_level='L1'
   AND ar.id=r.output_id AND ar.content_json->>'name'='get_agent_work'
   AND ar.content_sha256=c.response_sha256 AND ar.content_sha256=a.response_sha256
   AND c.response_ref_json->>'artifactId'=ar.id::text AND a.response_ref_json->>'artifactId'=ar.id::text)
 ,false)`;
export function completedWorkQueryWindowSQL(legacySQL) {
  const m=legacySQL.match(/count\(\*\) FILTER\(WHERE ([\s\S]+)\)\) FROM agent_runtime_outbox o ([\s\S]+)$/);
  if(!m||!m[1].startsWith('coalesce(')||!m[1].endsWith(')')||!m[1].includes('r.workflow_version IN(1,2,3,4)'))throw Error('PINNED_LEGACY_WINDOW_REQUIRED');
  return `SELECT json_build_object('total',count(*),'retained',count(*) FILTER(WHERE (${m[1]}) OR (${COMPLETED_WORK_QUERY_PREDICATE})),
 'legacyRetained',count(*) FILTER(WHERE ${m[1]}),'completedReadOnlyWorkRetained',count(*) FILTER(WHERE ${COMPLETED_WORK_QUERY_PREDICATE})) FROM agent_runtime_outbox o ${m[2]}`;
}
