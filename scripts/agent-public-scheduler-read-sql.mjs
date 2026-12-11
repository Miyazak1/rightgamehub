// Fixed historical query binding for disconnected compatibility SQL verification only.
const AGENT='c98abda1-d115-4e05-9c2e-43f68119386a';
// Exact read-only scheduler query projections. No host runner or scheduler changes.
export const SCHEDULER_PLANS_SQL="SELECT COALESCE(json_agg(rows),'[]'::json) FROM (SELECT enabled,next_fire_at,timezone,schedule_spec_json FROM agent_schedules WHERE agent_user_id='"+AGENT+"' AND workflow_key='blog.project.discovery-shadow') rows";
export const SCHEDULER_HEARTBEAT_SQL="SELECT COALESCE(json_agg(json_build_object('worker',config_json->'worker')),'[]'::json) FROM agent_schedules WHERE agent_user_id='"+AGENT+"' AND workflow_key='blog.project.discovery-shadow'";
