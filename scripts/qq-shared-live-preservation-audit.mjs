import fs from 'node:fs';import {createRequire} from 'node:module';
const s=JSON.parse(fs.readFileSync('/config/api.private.json','utf8')),baseline=JSON.parse(fs.readFileSync(0,'utf8'));
if(s.schemaVersion!=='qq-shared-live-api-v1'||baseline.labId!==s.labId||!Number.isFinite(Date.parse(baseline.at))||new URL(s.databaseUrl).hostname!=='postgres')throw Error('LOCAL_PRESERVATION_AUDIT_REQUIRED');
const {Pool}=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg'),pool=new Pool({connectionString:s.databaseUrl,max:1,statement_timeout:10000}),c=await pool.connect();
const stable=['users','agent_accounts','agent_blog_automation_settings','agent_capability_grants','agent_schedules','agent_provider_secrets','agent_memory_entries'];
const historical=['agent_interactions','agent_runs','agent_run_stages','agent_run_actions','agent_provider_calls','agent_tool_calls','agent_budget_reservations'];
try{
 await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const tables=[];
 for(const table of [...stable,...historical]){
  const filtered=historical.includes(table),actual=(await c.query(`SELECT count(*)::int AS count,md5(coalesce(jsonb_agg(to_jsonb(item) ORDER BY to_jsonb(item)::text)::text,'[]')) AS digest FROM ${table} item${filtered?(table==='agent_budget_reservations'?' WHERE reserved_at<$1':' WHERE created_at<$1'):''}`,filtered?[baseline.at]:[])).rows[0];
  tables.push({table,scope:filtered?'records-before-local-reload':'all-records',count:actual.count,unchanged:JSON.stringify(actual)===JSON.stringify(baseline.baseline[table])});
 }
 const oldFailures=(await c.query("SELECT id,state,error_code,attempts FROM agent_interactions WHERE id=ANY($1::uuid[]) ORDER BY id",[['47ac2b72-f979-5bf2-83a3-824b34ab802b','6df6b9b9-89c6-57ac-8c21-78d365aebf81']])).rows;
 const summary=(await c.query(`SELECT cache.algorithm,cache.expires_at,cache.body_json=(run.input_json#>'{contextV2,conversationData}') AS matches_frozen_model_input,
  (cache.body_json->>'sourceCount')::int AS source_count,jsonb_array_length(cache.body_json#>'{summary,items}') AS summary_items,
  jsonb_array_length(cache.body_json->'recent') AS recent_items,(cache.body_json#>>'{summary,providerCalls}')::int AS extra_model_calls,
  (SELECT count(*)::int FROM agent_conversation_summaries other WHERE other.agent_user_id=cache.agent_user_id AND other.scope_key=cache.scope_key AND other.fingerprint=cache.fingerprint) AS identical_cache_rows
  FROM agent_interactions message JOIN agent_runs run ON run.id=message.run_id AND run.agent_user_id=message.agent_user_id
  JOIN agent_conversation_summaries cache ON cache.agent_user_id=message.agent_user_id AND cache.fingerprint=run.input_json#>>'{contextV2,conversationData,summaryRef}'
  WHERE message.id=$1`,['dc91d139-fdba-5b13-8d65-9d18f6f1f02e'])).rows;
 const preserved=tables.every(x=>x.unchanged)&&oldFailures.length===2&&oldFailures.every(x=>x.state==='failed'&&x.attempts===1);
 const summaryVerified=summary.length===1&&summary[0].matches_frozen_model_input&&summary[0].source_count===7&&summary[0].summary_items===1&&summary[0].recent_items===6&&summary[0].extra_model_calls===0&&summary[0].identical_cache_rows===1;
 console.log(JSON.stringify({result:preserved&&summaryVerified?'LOCAL_SHARED_PRESERVATION_AND_SUMMARY_VERIFIED':'LOCAL_SHARED_PRESERVATION_REVIEW_REQUIRED',at:new Date().toISOString(),labId:s.labId,tables,oldFailures,summary,preserved,summaryVerified,historicalCacheOnly:true,readOnly:true,oldTasksRetried:false,onlineTouched:false}));
 if(!preserved||!summaryVerified)process.exitCode=1;
}finally{await c.query('ROLLBACK');c.release();await pool.end();}
