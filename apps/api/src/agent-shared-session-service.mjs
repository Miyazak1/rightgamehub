import {QQ_PRIVATE_SCOPE} from '../../../shared/qq-capability-access.mjs';
import {randomUUID} from 'node:crypto';
import {withTransaction} from './database.mjs';
import {withAgentMemoryReadOnly} from './agent-memory-readonly-transaction.mjs';
import {memoryExact,memoryFail,freezeMemory} from './agent-memory-readonly-contracts.mjs';
import {interactionUuid} from './agent-interaction-contracts.mjs';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
import {sessionSpace,normalizeSessionCommand,normalizeSessionBinding,parseSessionControl,SESSION_LIMITS} from './agent-shared-session-contracts.mjs';
const iso=v=>v?.toISOString?.()??v;
export function createAgentSharedSessionService({pool,interactionService,memory,clock=()=>new Date(),additionalControl=()=>false}={}){
 const agentId=interactionService?.agentId;
 if(!pool?.connect||!interactionUuid(agentId)||memory?.agentId!==agentId)memoryFail('AGENT_SESSION_CONFIG_REQUIRED',503);
 async function access(raw){
  if(!memoryExact(raw,['origin','interactionId'])||!interactionUuid(raw.interactionId))memoryFail('AGENT_SESSION_ACCESS_INVALID');
  const a=sessionSpace(raw.origin);await interactionService.authorize(a.origin);await memory.contextRevision(raw);
  const row=await withAgentMemoryReadOnly(pool,async c=>(await c.query("SELECT * FROM agent_interactions WHERE id=$1 AND agent_user_id=$2 AND channel=$3 AND actor_ref=$4 AND conversation_ref=$5 AND kind='message'",[raw.interactionId,agentId,a.origin.channel,a.origin.actorRef,a.origin.conversationRef])).rows[0]);
  if(!row)memoryFail('AGENT_SESSION_NOT_FOUND',404);return{...a,row};
 }
 const lock=(c,key)=>c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[agentId+':shared-space:'+key]);
 async function invites(a,values=[]){
  if(a.origin.groupId===QQ_PRIVATE_SCOPE&&values.some(actor=>actor!==a.origin.actorRef))memoryFail('AGENT_SESSION_INVITEE_INVALID');
  const resolved=[];
  for(let actor of values){
   if(a.origin.channel==='web'&&!interactionUuid(actor)){
    if(!/^[a-z][a-z0-9-]{2,31}$/.test(actor))memoryFail('AGENT_SESSION_INVITEE_INVALID');
    const user=await withAgentMemoryReadOnly(pool,async c=>(await c.query("SELECT id FROM users WHERE profile_handle=$1 AND account_type='human' AND status='active'",[actor])).rows[0]);
    if(!user)memoryFail('AGENT_SESSION_INVITEE_INVALID');actor=user.id;
   }
   const origin=a.origin.channel==='web'?{...a.origin,platformUserId:actor,actorRef:actor}:{...a.origin,actorRef:actor,conversationRef:[a.origin.botId,a.origin.groupId,actor].join(':')};
   await interactionService.authorize(origin);if(!resolved.includes(actor))resolved.push(actor);
  }
  return resolved;
 }
 async function leaveOther(c,a,target,now){
  const others=(await c.query("SELECT session_id FROM agent_shared_session_members WHERE agent_user_id=$1 AND space_key=$2 AND actor_ref=$3 AND state='joined' AND session_id<>$4",[agentId,a.key,a.origin.actorRef,target])).rows;
  for(const r of others){
   await c.query("UPDATE agent_shared_session_members SET state='left',revision=revision+1,updated_at=$4 WHERE agent_user_id=$1 AND session_id=$2 AND actor_ref=$3",[agentId,r.session_id,a.origin.actorRef,now]);
   await c.query("UPDATE agent_shared_sessions SET revision=revision+1,updated_at=$3 WHERE agent_user_id=$1 AND id=$2 AND state='open'",[agentId,r.session_id,now]);
  }
 }
 async function execute(rawAccess,rawCommand,{onApplied=null}={}){
  const command=normalizeSessionCommand(rawCommand),a=await access(rawAccess),now=clock();if(!Number.isFinite(now.getTime()))memoryFail('AGENT_SESSION_CLOCK_INVALID');
  if(['create','invite'].includes(command.operation))command.invitees=await invites(a,command.invitees);const digest=stableHash({command,sourceInteractionId:a.row.id});
  return withTransaction(pool,async c=>{
   await lock(c,a.key);
   const prior=(await c.query('SELECT request_sha256,receipt_json FROM agent_shared_session_events WHERE agent_user_id=$1 AND space_key=$2 AND actor_ref=$3 AND request_id=$4',[agentId,a.key,a.origin.actorRef,command.requestId])).rows[0];
   if(prior){if(prior.request_sha256!==digest)memoryFail('AGENT_SESSION_REQUEST_CONFLICT',409);await interactionService.authorize(a.origin);return{...prior.receipt_json,replayed:true};}
   const usage=(await c.query("SELECT count(*)FILTER(WHERE created_at>$4::timestamptz-interval '1 minute')::int AS recent_controls,count(*)::int AS day_controls FROM agent_shared_session_events WHERE agent_user_id=$1 AND space_key=$2 AND actor_ref=$3 AND created_at>$4::timestamptz-interval '1 day'",[agentId,a.key,a.origin.actorRef,now])).rows[0];
   if(!['close','leave'].includes(command.operation)&&(usage.recent_controls>=SESSION_LIMITS.commandsPerMinute||usage.day_controls>=SESSION_LIMITS.commandsPerDay))memoryFail('AGENT_SESSION_CONTROL_LIMIT',429);
   let session,id=command.sessionId;
   if(command.operation==='create'){
    if((await c.query("SELECT count(*)::int n FROM agent_shared_sessions WHERE agent_user_id=$1 AND space_key=$2 AND state='open' AND expires_at>$3",[agentId,a.key,now])).rows[0].n>=SESSION_LIMITS.openSessions)memoryFail('AGENT_SESSION_SPACE_LIMIT',409);
    id=randomUUID();await leaveOther(c,a,id,now);
    session=(await c.query("INSERT INTO agent_shared_sessions(agent_user_id,id,space_key,space_json,channel,owner_ref,title,state,revision,expires_at,created_at,updated_at)VALUES($1,$2,$3,$4,$5,$6,$7,'open',1,$8,$9,$9)RETURNING *",[agentId,id,a.key,a.space,a.origin.channel,a.origin.actorRef,command.title,new Date(now.getTime()+command.lifetimeSeconds*1000),now])).rows[0];
    await c.query("INSERT INTO agent_shared_session_members(agent_user_id,session_id,space_key,actor_ref,conversation_ref,state,revision,joined_at,updated_at)VALUES($1,$2,$3,$4,$5,'joined',1,clock_timestamp(),$6)",[agentId,id,a.key,a.origin.actorRef,a.origin.conversationRef,now]);
   }else{
    session=(await c.query('SELECT * FROM agent_shared_sessions WHERE agent_user_id=$1 AND id=$2 AND space_key=$3 FOR UPDATE',[agentId,id,a.key])).rows[0];
    const member=(await c.query('SELECT * FROM agent_shared_session_members WHERE agent_user_id=$1 AND session_id=$2 AND actor_ref=$3',[agentId,id,a.origin.actorRef])).rows[0];
    if(!session||(session.channel==='web'&&!member&&session.owner_ref!==a.origin.actorRef))memoryFail('AGENT_SESSION_NOT_FOUND',404);
    if(session.state!=='open'||new Date(session.expires_at)<=now)memoryFail('AGENT_SESSION_CLOSED',409);
    if(session.revision!==command.expectedRevision)memoryFail('AGENT_SESSION_REVISION_CONFLICT',409);
    if(['close','rename','invite'].includes(command.operation)&&session.owner_ref!==a.origin.actorRef)memoryFail('AGENT_SESSION_OWNER_REQUIRED',403);
    if(command.operation==='join'){
     if(member?.state==='joined'&&member.conversation_ref===a.origin.conversationRef)memoryFail('AGENT_SESSION_ALREADY_JOINED',409);
     if((await c.query("SELECT count(*)::int n FROM agent_shared_session_members WHERE agent_user_id=$1 AND session_id=$2 ",[agentId,id])).rows[0].n>=SESSION_LIMITS.members&&(!member||member.state==='left'))memoryFail('AGENT_SESSION_MEMBER_LIMIT',409);
     await leaveOther(c,a,id,now);
     await c.query("INSERT INTO agent_shared_session_members(agent_user_id,session_id,space_key,actor_ref,conversation_ref,state,revision,joined_at,updated_at)VALUES($1,$2,$3,$4,$5,'joined',1,clock_timestamp(),$6)ON CONFLICT(agent_user_id,session_id,actor_ref)DO UPDATE SET state='joined',conversation_ref=EXCLUDED.conversation_ref,revision=agent_shared_session_members.revision+1,joined_at=clock_timestamp(),updated_at=EXCLUDED.updated_at",[agentId,id,a.key,a.origin.actorRef,a.origin.conversationRef,now]);
    }else if(command.operation==='leave'){
     if(member?.state!=='joined')memoryFail('AGENT_SESSION_NOT_JOINED',403);
     await c.query("UPDATE agent_shared_session_members SET state='left',revision=revision+1,updated_at=$4 WHERE agent_user_id=$1 AND session_id=$2 AND actor_ref=$3",[agentId,id,a.origin.actorRef,now]);
    }
    session=(await c.query('UPDATE agent_shared_sessions SET revision=revision+1,title=$3,state=$4,updated_at=$5 WHERE agent_user_id=$1 AND id=$2 RETURNING *',[agentId,id,command.operation==='rename'?command.title:session.title,command.operation==='close'?'closed':'open',now])).rows[0];
    if(command.operation==='close')await c.query("UPDATE agent_shared_session_members SET state='left',revision=revision+1,updated_at=$3 WHERE agent_user_id=$1 AND session_id=$2 AND state<>'left'",[agentId,id,now]);
   }
   if(['create','invite'].includes(command.operation))for(const actor of command.invitees??[]){
    if(actor===a.origin.actorRef)continue;
    const exists=(await c.query('SELECT 1 FROM agent_shared_session_members WHERE agent_user_id=$1 AND session_id=$2 AND actor_ref=$3',[agentId,id,actor])).rows[0];
    if(exists)continue;
    if((await c.query("SELECT count(*)::int n FROM agent_shared_session_members WHERE agent_user_id=$1 AND session_id=$2 AND state IN ('invited','joined')",[agentId,id])).rows[0].n>=SESSION_LIMITS.members)memoryFail('AGENT_SESSION_MEMBER_LIMIT',409);
    await c.query("INSERT INTO agent_shared_session_members(agent_user_id,session_id,space_key,actor_ref,conversation_ref,state,revision,updated_at)VALUES($1,$2,$3,$4,'','invited',1,$5)",[agentId,id,a.key,actor,now]);
   }
   const receipt={schemaVersion:'agent-session-receipt-v1',sessionId:id,operation:command.operation,revision:session.revision,state:session.state,expiresAt:iso(session.expires_at),permissionsChanged:false,historyDeleted:false};
   await c.query('INSERT INTO agent_shared_session_events(agent_user_id,session_id,space_key,actor_ref,request_id,request_sha256,operation,receipt_json,source_interaction_id,created_at)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[agentId,id,a.key,a.origin.actorRef,command.requestId,digest,command.operation,receipt,a.row.id,now]);
   if(onApplied!==null){if(typeof onApplied!=='function')memoryFail('AGENT_SESSION_BINDING_INVALID');await onApplied(c,receipt,a);}
   await interactionService.authorize(a.origin);return{...receipt,replayed:false};
  });
 }
 async function list(rawAccess){
  const a=await access(rawAccess),rows=await withAgentMemoryReadOnly(pool,async c=>(await c.query(`SELECT s.id,s.title,s.owner_ref,s.state,s.revision,s.expires_at,m.state AS participation,m.conversation_ref,
    (SELECT count(*)::int FROM agent_shared_session_members p WHERE p.agent_user_id=s.agent_user_id AND p.session_id=s.id AND p.state='joined') AS members
    FROM agent_shared_sessions s LEFT JOIN agent_shared_session_members m ON m.agent_user_id=s.agent_user_id AND m.session_id=s.id AND m.actor_ref=$3
    WHERE s.agent_user_id=$1 AND s.space_key=$2 AND (s.channel='qq' OR m.actor_ref IS NOT NULL OR s.owner_ref=$3) ORDER BY s.created_at DESC,s.id LIMIT 20`,[agentId,a.key,a.origin.actorRef])).rows);
  await interactionService.authorize(a.origin);
  return freezeMemory({schemaVersion:'agent-session-list-v1',items:rows.map(r=>({sessionId:r.id,title:r.title,state:new Date(r.expires_at)<=clock()?'expired':r.state,revision:r.revision,expiresAt:iso(r.expires_at),participation:r.participation??'none',focused:r.participation==='joined'&&r.conversation_ref===a.origin.conversationRef,owner:r.owner_ref===a.origin.actorRef,members:r.members})),limits:SESSION_LIMITS,toolPermissionsInherited:false});
 }
 async function prepareMessage(rawOrigin,input){
  const a=sessionSpace(rawOrigin);await interactionService.authorize(a.origin);
  if(parseSessionControl(input.message))return{sharedSessionControl:1};
  if(a.origin.channel==='qq'&&additionalControl(input.message))return{sharedSessionControl:1};
  if(/^记忆(?:\s|$)/u.test(input.message))return{};
  const row=await withAgentMemoryReadOnly(pool,async c=>(await c.query("SELECT s.id,s.revision,m.revision AS member_revision FROM agent_shared_sessions s JOIN agent_shared_session_members m ON m.agent_user_id=s.agent_user_id AND m.session_id=s.id WHERE s.agent_user_id=$1 AND s.space_key=$2 AND m.actor_ref=$3 AND m.conversation_ref=$4 AND m.state='joined' AND s.state='open' AND s.expires_at>$5",[agentId,a.key,a.origin.actorRef,a.origin.conversationRef,clock()])).rows[0]);
  return row?{sharedSession:{schemaVersion:'agent-session-binding-v1',sessionId:row.id,sessionRevision:row.revision,memberRevision:row.member_revision}}:{};
 }
 async function bindAccepted(c,row){
  if(!row.input_json.messageV2?.sharedSession)return;
  const a=sessionSpace(row.origin_json),binding=normalizeSessionBinding(row.input_json.messageV2.sharedSession);await lock(c,a.key);
  const live=(await c.query("SELECT s.revision,m.revision AS member_revision FROM agent_shared_sessions s JOIN agent_shared_session_members m ON m.agent_user_id=s.agent_user_id AND m.session_id=s.id WHERE s.agent_user_id=$1 AND s.id=$2 AND s.space_key=$3 AND s.state='open' AND s.expires_at>$6 AND m.actor_ref=$4 AND m.conversation_ref=$5 AND m.state='joined'",[agentId,binding.sessionId,a.key,a.origin.actorRef,a.origin.conversationRef,clock()])).rows[0];
  if(!live||live.revision!==binding.sessionRevision||live.member_revision!==binding.memberRevision)memoryFail('AGENT_SESSION_SOURCE_CHANGED',409);
  await c.query('INSERT INTO agent_shared_session_messages(agent_user_id,interaction_id,session_id,actor_ref,member_revision,session_revision,input_sha256,created_at)VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[agentId,row.id,binding.sessionId,a.origin.actorRef,binding.memberRevision,binding.sessionRevision,row.input_sha256,row.created_at]);
 }
 async function verifyReceipt(rawAccess,command,receipt){
  const a=await access(rawAccess),normalized=normalizeSessionCommand(command),r=await withAgentMemoryReadOnly(pool,async c=>(await c.query('SELECT e.receipt_json,e.request_sha256,s.revision FROM agent_shared_session_events e JOIN agent_shared_sessions s ON s.agent_user_id=e.agent_user_id AND s.id=e.session_id WHERE e.agent_user_id=$1 AND e.space_key=$2 AND e.actor_ref=$3 AND e.request_id=$4',[agentId,a.key,a.origin.actorRef,normalized.requestId])).rows[0]);
  if(['create','invite'].includes(normalized.operation))normalized.invitees=await invites(a,normalized.invitees);
  const expected={...receipt};delete expected.replayed;
  if(!r||r.request_sha256!==stableHash({command:normalized,sourceInteractionId:a.row.id})||stableHash(r.receipt_json)!==stableHash(expected)||r.revision!==receipt.revision)memoryFail('AGENT_SESSION_SOURCE_CHANGED',409);
  return true;
 }
 return Object.freeze({agentId,access,execute,list,prepareMessage,bindAccepted,verifyReceipt});
}
