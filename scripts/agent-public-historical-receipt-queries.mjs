// Read-only historical receipt contracts. These functions return SQL only;
// importing this module performs no queries or host operations.
const fail=code=>{throw Error(code);};
export const ONLINE_SQL=Object.freeze({
 participants:"SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY agent_user_id,channel,actor_ref)::text,'')) FROM agent_channel_participants t",
 usage:"SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY id)::text,'')) FROM agent_budget_reservations t",
 interactions:"SELECT count(*) FROM agent_interactions WHERE state IN ('queued','running','waiting','needs-review')",
 runs:"SELECT count(*) FROM agent_runs WHERE status IN ('queued','running','waiting','uncertain')",
 stages:"SELECT count(*) FROM agent_run_stages WHERE status IN ('queued','leased','running','waiting','uncertain','blocked')",
 blockingEvents:"SELECT count(*) FROM agent_runtime_outbox o LEFT JOIN agent_run_stages s ON o.aggregate_type='stage' AND o.aggregate_id=s.id WHERE o.status<>'delivered' AND (s.id IS NULL OR s.status NOT IN ('succeeded','failed','cancelled'))",
 registered:"SELECT count(*) FROM agent_workflow_definitions WHERE workflow_key='agent.github.search' AND workflow_version=1 AND status='active'"
});
export function qqAcceptanceSQL(since){
 if(!Number.isFinite(Date.parse(since)))fail('COMPLETED_DEPLOYMENT_REQUIRED');const time=new Date(since).toISOString();
 return "SELECT COALESCE(json_agg(json_build_object('id',m.message_id,'status',m.status,'remoteConfirmed',m.remote_message_id IS NOT NULL,'expectedReplyDelivered',(m.status='delivered' AND m.remote_message_id IS NOT NULL AND position('QQ通道验收成功' in COALESCE(m.reply,''))>0) OR EXISTS(SELECT 1 FROM mooyu_qq.agent_deliveries d JOIN mooyu_qq.messages r ON r.channel_id=d.channel_id AND r.message_id=d.message_id WHERE d.channel_id=m.channel_id AND d.source_message_id=m.message_id AND r.status='delivered' AND r.remote_message_id IS NOT NULL AND position('QQ通道验收成功' in COALESCE(r.reply,''))>0),'error',m.error_code)),'[]'::json) FROM mooyu_qq.messages m WHERE m.created_at>='"+time+"' AND m.origin_group_id='905757031' AND m.input_text LIKE '%QQ独立插件验收20261124R1%'";
}
export function newMessageAcceptanceSQL(since){if(!Number.isFinite(Date.parse(since)))fail('COMPLETED_DEPLOYMENT_REQUIRED');const t=new Date(since).toISOString();return "SELECT COALESCE(json_agg(json_build_object('id',m.message_id,'state',m.status,'replyDelivered',(m.status='delivered' AND m.remote_message_id IS NOT NULL AND position('QQ观测通道正常' in COALESCE(m.reply,''))>0) OR EXISTS(SELECT 1 FROM mooyu_qq.agent_deliveries d JOIN mooyu_qq.messages r ON r.channel_id=d.channel_id AND r.message_id=d.message_id WHERE d.channel_id=m.channel_id AND d.source_message_id=m.message_id AND r.status='delivered' AND r.remote_message_id IS NOT NULL AND position('QQ观测通道正常' in COALESCE(r.reply,''))>0))),'[]'::json) FROM mooyu_qq.messages m WHERE m.created_at>='"+t+"' AND m.origin_group_id='905757031' AND m.input_text LIKE '%QQ观测修复验收20261125R1%'";}
