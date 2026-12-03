import fs from 'node:fs';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const {Pool}=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const api=JSON.parse(fs.readFileSync('/config/api.private.json','utf8'));
const worker=JSON.parse(fs.readFileSync('/config/worker.private.json','utf8'));
if(api.schemaVersion!=='qq-context-live-api-v1'||worker.labId!==api.labId||!/^qq_context_live_[a-f0-9]{32}$/.test(api.labId))throw Error('LOCAL_LAB_REQUIRED');
const sha=v=>createHash('sha256').update(String(v)).digest('hex');
const results={at:new Date().toISOString(),labId:api.labId,readOnly:true,productionTouched:false};
async function read(url,action){
 const u=new URL(url);if(!['postgres','qq-postgres'].includes(u.hostname)||!/^\/(qa_ledger_test_|mooyu_qq_local_live_)[a-f0-9]{32}$/.test(u.pathname))throw Error('ISOLATED_DATABASE_REQUIRED');
 const pool=new Pool({connectionString:url,max:1,statement_timeout:10000});const c=await pool.connect();
 try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');return await action(c);}finally{await c.query('ROLLBACK');c.release();await pool.end();}
}
results.api=await read(api.databaseUrl,async c=>{
 const agent=(await c.query('SELECT user_id FROM agent_accounts WHERE provision_key=$1',[api.labId])).rows[0]?.user_id;
 const rows=(await c.query('SELECT i.*,r.workflow_version,r.input_json AS run_input FROM agent_interactions i LEFT JOIN agent_runs r ON r.id=i.run_id WHERE i.agent_user_id=$1 ORDER BY i.created_at',[agent])).rows;
 const messages=rows.map(r=>{
  if(!r.input_json.message.includes(api.marker))throw Error('NON_TEST_MESSAGE_PRESENT');
  const ctx=r.run_input?.contextV2,quote=ctx?.quote,reply=r.result_json?.reply??'';
  return{id:r.id,state:r.state,error:r.error_code,actorSuffix:r.actor_ref.slice(-4),createdAt:r.created_at,workflowVersion:r.workflow_version,
   nativeMessageIdSha256:sha(r.event_ref),inputSha256:sha(r.input_json.message),replySha256:sha(reply),replyLength:reply.length,
   nonceMatches:{a:reply.includes('青石4729'),b:reply.includes('松林8356'),c:reply.includes('海风6912'),d:reply.includes('山谷3084'),recovery:reply.includes('恢复成功6291')},
   requiredContextVersion:r.input_json.messageV2?.requiredContextVersion,source:r.input_json.messageV2?.channelSource?{hasNativeQuote:r.input_json.messageV2.channelSource.replyMessageId!==null,quotedNativeIdSha256:r.input_json.messageV2.channelSource.replyMessageId===null?null:sha(r.input_json.messageV2.channelSource.replyMessageId),mentionsCount:r.input_json.messageV2.channelSource.mentions.length}:null,
   referenceResolution:r.input_json.messageV2?.referenceResolution?.state??null,context:ctx?{schemaVersion:ctx.schemaVersion,quoteState:quote?.state,quoteReason:quote?.reason,quoteReference:quote?.reference,quoteContentSha256:quote?.contentSha256,quoteAuthority:quote?.authority,
    quotePlaintextSha256:quote?.content?.text?sha(quote.content.text):null,quoteProvenance:quote?.provenance,sources:ctx.sources.map(x=>({reference:x.reference,contentSha256:x.contentSha256,provenance:x.provenance})),sourceScopeVerified:ctx.sources.every(x=>{const source=rows.find(y=>y.id===x.provenance?.recordId);return source?.actor_ref===r.actor_ref&&source?.conversation_ref===r.conversation_ref&&source?.channel===r.channel;})}:null};
 });
 const provider=(await c.query('SELECT p.status,p.model_id,p.usage_json,p.response_ref_json,p.error_code,a.run_id FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1 ORDER BY p.created_at',[agent])).rows.map(x=>({status:x.status,model:x.model_id,usage:x.usage_json,finishReason:x.response_ref_json?.finishReason,error:x.error_code,runId:x.run_id}));
 const counts={interactions:rows.length,tasks:rows.filter(x=>x.kind!=='message').length,toolCalls:(await c.query('SELECT count(*)::int AS n FROM agent_tool_calls t JOIN agent_run_actions a ON a.id=t.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[agent])).rows[0].n};
 const policy=(await c.query('SELECT enabled FROM agent_blog_automation_settings WHERE agent_user_id=$1',[agent])).rows[0];
 return{messages,provider,counts,blogAutomationEnabled:policy?.enabled??null};
});
results.qq=await read(worker.env.QQ_DATABASE_URL,async c=>{
 const rows=(await c.query('SELECT message_id,user_id,status,reply,remote_message_id,error_code FROM mooyu_qq.messages WHERE channel_id=$1 ORDER BY created_at',[worker.config.botId+':'+worker.config.groupId])).rows;
 return{messages:rows.map(r=>({nativeMessageIdSha256:sha(r.message_id),actorSuffix:r.user_id.slice(-4),status:r.status,replySha256:sha(r.reply??''),remoteIdPresent:!!r.remote_message_id,remoteIdSha256:r.remote_message_id?sha(r.remote_message_id):null,error:r.error_code})),events:(await c.query('SELECT event_type,count(*)::int AS count FROM mooyu_qq.events GROUP BY event_type ORDER BY event_type')).rows};
});
console.log(JSON.stringify(results));
