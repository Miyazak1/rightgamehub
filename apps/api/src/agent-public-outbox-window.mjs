import {workflowManifestDigest} from './agent-runtime-contracts.mjs';

// Startup/publication review only. This classifies without dispatching,
// acknowledging, deleting or rewriting retained events. Unknown rows block.
export async function readPublicOutboxWindow(client) {
  const definitions=(await client.query(`SELECT DISTINCT d.manifest_sha256,d.manifest_json
    FROM agent_runtime_outbox o JOIN agent_run_stages s ON o.aggregate_type='stage' AND s.id=o.aggregate_id
    JOIN agent_runs r ON r.id=s.run_id
    JOIN agent_workflow_definitions d ON d.workflow_key=r.workflow_key
      AND d.workflow_version=r.workflow_version AND d.manifest_sha256=r.manifest_sha256
    WHERE o.status<>'delivered' LIMIT 501`)).rows;
  if(definitions.length>500)throw Object.assign(Error('AGENT_PUBLIC_OUTBOX_REVIEW_LIMIT'),{code:'AGENT_PUBLIC_OUTBOX_REVIEW_LIMIT'});
  const verified=[];let invalidDefinitions=0;
  for(const definition of definitions){
    try{if(workflowManifestDigest(definition.manifest_json)===definition.manifest_sha256)verified.push(definition.manifest_sha256);else invalidDefinitions++;}
    catch{invalidDefinitions++;}
  }
  const row=(await client.query(`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE COALESCE(
      o.status='pending' AND o.attempts=0 AND o.lease_token IS NULL AND o.lease_until IS NULL
      AND o.delivered_at IS NULL AND o.last_error_code IS NULL AND o.last_error_message IS NULL
      AND o.aggregate_type='stage' AND o.event_type='stage.available'
      AND o.payload_json=jsonb_build_object('runId',r.id::text,'stageId',s.id::text,'stageKey',s.stage_key)
      AND EXISTS(SELECT 1 FROM generate_series(0,s.attempt) attempt
        WHERE o.dedupe_key='stage-available:'||s.id::text||':'||attempt::text)
      AND r.status IN ('succeeded','rejected','failed','cancelled') AND r.finished_at IS NOT NULL
      AND r.finished_at<=now() AND r.finished_at>=r.created_at
      AND s.status IN ('succeeded','skipped','failed','cancelled') AND s.finished_at IS NOT NULL
      AND s.finished_at<=r.finished_at AND s.finished_at>=s.created_at
      AND s.lease_token IS NULL AND s.leased_by IS NULL AND s.lease_until IS NULL AND s.attempt_started_at IS NULL
      AND d.manifest_sha256=ANY($1::text[])
      AND d.manifest_json->>'workflowKey'=r.workflow_key
      AND d.manifest_json->>'workflowVersion'=r.workflow_version::text
      AND d.manifest_json->'stages'->s.ordinal->>'key'=s.stage_key
      AND d.manifest_json->'stages'->s.ordinal->>'kind'=s.kind
      AND d.manifest_json->'stages'->s.ordinal->'dependsOn'=to_jsonb(s.depends_on)
      AND d.manifest_json->'stages'->s.ordinal->>'maxAttempts'=s.max_attempts::text
      AND d.manifest_json->'stages'->s.ordinal->>'timeoutSeconds'=s.timeout_seconds::text,
      false))::int AS retained
    FROM agent_runtime_outbox o LEFT JOIN agent_run_stages s ON o.aggregate_type='stage' AND s.id=o.aggregate_id
    LEFT JOIN agent_runs r ON r.id=s.run_id
    LEFT JOIN agent_workflow_definitions d ON d.workflow_key=r.workflow_key
      AND d.workflow_version=r.workflow_version AND d.manifest_sha256=r.manifest_sha256
    WHERE o.status<>'delivered'`,[verified])).rows[0];
  if(!Number.isSafeInteger(row?.total)||!Number.isSafeInteger(row?.retained)||row.retained<0||row.retained>row.total)throw Object.assign(Error('AGENT_PUBLIC_OUTBOX_PROOF_INVALID'),{code:'AGENT_PUBLIC_OUTBOX_PROOF_INVALID'});
  return {policy:'public-terminal-stage-available-v1',total:row.total,retained:row.retained,blocking:row.total-row.retained,invalidDefinitions,eventsModified:false};
}
