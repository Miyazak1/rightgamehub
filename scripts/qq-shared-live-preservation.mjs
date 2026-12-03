export const sharedLabProtectedTables=Object.freeze(['users','agent_accounts','agent_blog_automation_settings','agent_capability_grants','agent_schedules','agent_interactions','agent_runs','agent_run_stages','agent_run_actions','agent_provider_calls','agent_provider_secrets','agent_tool_calls','agent_budget_reservations','agent_memory_entries','agent_shared_sessions','agent_shared_session_members','agent_shared_session_messages','agent_shared_session_events','agent_conversation_summaries']);
export async function sharedLabPreservationSnapshot(pool){
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const result={};
 for(const table of sharedLabProtectedTables)result[table]=(await c.query(`SELECT count(*)::int AS count,md5(coalesce(jsonb_agg(to_jsonb(item) ORDER BY to_jsonb(item)::text)::text,'[]')) AS digest FROM ${table} item`)).rows[0];return result;
 }finally{await c.query('ROLLBACK');c.release();}
}
