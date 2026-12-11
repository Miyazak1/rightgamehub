// Exact pure outbox evidence and existing QQ participant adoption contracts.
// This module returns evidence or SQL only; importing it performs no I/O.
const fail=code=>{throw Error(code);};
const uuid=v=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v??'');
export function assessOutboxWindow(proof){
 if(!proof||!Number.isSafeInteger(proof.total)||!Number.isSafeInteger(proof.retainedCompleted)||proof.total<0||proof.retainedCompleted<0||proof.retainedCompleted>proof.total)fail('INVALID_OUTBOX_WINDOW_PROOF');
 return{total:proof.total,retainedCompleted:proof.retainedCompleted,blocking:proof.total-proof.retainedCompleted,eventsModified:false};
}
export function legacyQQParticipantStatements(agentId,policies){
 if(!uuid(agentId)||!Array.isArray(policies)||policies.length!==1||typeof policies[0].enabled!=='boolean'||!Array.isArray(policies[0].allowedUsers)||policies[0].allowedUsers.length===0||policies[0].allowedUsers.some(v=>typeof v!=='string'||!/^\d{5,20}$/.test(v))||new Set(policies[0].allowedUsers).size!==policies[0].allowedUsers.length)fail('LEGACY_QQ_ALLOWLIST_REVIEW_REQUIRED');
 // Existing denials/revisions are authoritative. This adds no capability grant,
 // administrator role or group policy and never overwrites an existing actor.
 return policies[0].allowedUsers.map(actor=>`INSERT INTO agent_channel_participants(agent_user_id,channel,actor_ref,can_invoke,status,updated_by_user_id) SELECT user_id,'qq','${actor}',${policies[0].enabled?'true':'false'},'active',operator_user_id FROM agent_accounts WHERE user_id='${agentId}' ON CONFLICT(agent_user_id,channel,actor_ref) DO NOTHING`);
}
