// API/interaction-executor release only. Targeted executors do not dispatch
// the global outbox. Every retained event must belong to a finished run/stage.
// This never requeues, dispatches, deletes or marks an event delivered.
export const ENTRY_OUTBOX_SQL=`SELECT json_build_object('total',count(*),'retained',count(*) FILTER(WHERE coalesce(
 o.aggregate_type='stage' AND o.event_type='stage.available' AND o.status='pending'
 AND o.attempts=0 AND o.delivered_at IS NULL AND o.lease_until IS NULL AND o.lease_token IS NULL
 AND r.status IN ('succeeded','failed') AND r.finished_at IS NOT NULL AND r.finished_at<=now()
 AND s.status IN ('succeeded','failed') AND s.finished_at IS NOT NULL AND s.finished_at<=now()
 AND s.lease_until IS NULL AND s.lease_token IS NULL AND s.leased_by IS NULL AND s.attempt_started_at IS NULL
 AND (r.status='failed' OR s.status='succeeded')
 AND o.payload_json->>'runId'=r.id::text AND o.payload_json->>'stageId'=s.id::text AND o.payload_json->>'stageKey'=s.stage_key
 AND ((r.workflow_key='agent.conversation.turn' AND r.workflow_version IN(1,2,3,4) AND s.stage_key='respond')
 OR (r.workflow_key='agent.github.search' AND s.stage_key IN('plan','search','gather','verify'))
 OR (r.workflow_key IN('blog.project.discovery-shadow','blog.project.single') AND r.status='succeeded'))
 ,false))) FROM agent_runtime_outbox o LEFT JOIN agent_run_stages s ON o.aggregate_type='stage' AND s.id=o.aggregate_id LEFT JOIN agent_runs r ON r.id=s.run_id WHERE o.status<>'delivered'`;
export function assessEntryOutbox(value){
 if(!value||!Number.isSafeInteger(value.total)||!Number.isSafeInteger(value.retained)||value.total<0||value.retained<0||value.retained>value.total)throw Error('ENTRY_OUTBOX_PROOF_INVALID');
 return{...value,blocking:value.total-value.retained,eventsModified:false};
}
