import fs from 'node:fs';import {createRequire} from 'node:module';
const s=JSON.parse(fs.readFileSync('/config/production-entry.private.json','utf8'));
if(s.schemaVersion!=='local-production-entry-v1'||new URL(process.env.DATABASE_URL).pathname!=='/qa_ledger_test_'+s.id)throw Error('ISOLATED_FORMAL_ENTRY_REQUIRED');
const {Pool}=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg'),pool=new Pool({connectionString:process.env.DATABASE_URL,max:2}),c=await pool.connect();
try{
 await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const count=async(sql,args=[s.agentId])=>(await c.query(sql,args)).rows[0].n;
 const messages=(await c.query('SELECT id,state,error_code,actor_ref,channel,run_id FROM agent_interactions WHERE agent_user_id=$1 ORDER BY created_at',[s.agentId])).rows;
 const memory=(await c.query('SELECT memory_id,scope_json,revision,state,kind FROM agent_memory_entries WHERE agent_user_id=$1 ORDER BY created_at',[s.agentId])).rows;
 const versions=await count('SELECT count(*)::int n FROM agent_memory_preference_versions WHERE agent_user_id=$1'),events=await count('SELECT count(*)::int n FROM agent_memory_control_events WHERE agent_user_id=$1');
 const sourceLinks=(await c.query("SELECT count(*)::int n FROM agent_memory_preference_versions v JOIN agent_interactions i ON i.id=(v.source_json->>'interactionId')::uuid AND i.agent_user_id=v.agent_user_id JOIN agent_memory_entries e ON e.agent_user_id=v.agent_user_id AND e.memory_id=v.memory_id WHERE v.agent_user_id=$1 AND i.actor_ref=e.scope_json->>'actorRef' AND i.conversation_ref=e.scope_json->>'conversationRef'",[s.agentId])).rows[0].n;
 const providerCalls=await count('SELECT count(*)::int n FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1'),toolCalls=await count('SELECT count(*)::int n FROM agent_tool_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1');
 const qq=(await c.query("SELECT to_regclass('mooyu_qq.messages') present")).rows[0].present?{messages:(await c.query('SELECT status,count(*)::int n FROM mooyu_qq.messages GROUP BY status')).rows}:null;
 console.log(JSON.stringify({result:'FORMAL_ENTRY_READONLY_AUDIT',at:new Date().toISOString(),labId:s.id,messages,memory,versions,events,sourceLinks,providerCalls,toolCalls,schedules:await count('SELECT count(*)::int n FROM agent_schedules WHERE agent_user_id=$1'),runs:await count('SELECT count(*)::int n FROM agent_runs WHERE agent_user_id=$1'),qq,readOnly:true,onlineTouched:false}));
}finally{await c.query('ROLLBACK');c.release();await pool.end();}
