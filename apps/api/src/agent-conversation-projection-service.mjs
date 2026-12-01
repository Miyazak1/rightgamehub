import {withAgentMemoryReadOnly} from './agent-memory-readonly-transaction.mjs';
import {withTransaction} from './database.mjs';
import {memoryFail} from './agent-memory-readonly-contracts.mjs';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
import {SESSION_LIMITS,sessionSpace,normalizeSessionBinding} from './agent-shared-session-contracts.mjs';
import {buildConversationSummary} from './agent-conversation-summary.mjs';
import {interactionUuid} from './agent-interaction-contracts.mjs';
const iso=v=>v?.toISOString?.()??v;
export function createAgentConversationProjectionService({pool,interactionService,memory,sessions=null,clock=()=>new Date(),summariesEnabled=true}){
 const agentId=interactionService.agentId;
 async function read(access,deadline){
  const check=()=>{if(Date.now()>deadline)memoryFail('AGENT_SESSION_READ_DEADLINE_EXCEEDED',503);};check();
  const origin=sessionSpace(access.origin).origin;await interactionService.authorize(origin);await memory.contextRevision(access);
  const data=await withAgentMemoryReadOnly(pool,async c=>{
   const anchor=(await c.query("SELECT * FROM agent_interactions WHERE id=$1 AND agent_user_id=$2 AND channel=$3 AND actor_ref=$4 AND conversation_ref=$5 AND kind='message'",[access.interactionId,agentId,origin.channel,origin.actorRef,origin.conversationRef])).rows[0];
   if(!anchor)memoryFail('AGENT_MEMORY_NOT_FOUND',404);
   const binding=anchor.input_json.messageV2?.sharedSession;let rows,scopeKey,revision,session=null;
   if(binding){
    if(!sessions)memoryFail('AGENT_SESSION_EXECUTOR_REQUIRED',409);normalizeSessionBinding(binding);
    const a=sessionSpace(origin),r=(await c.query(`SELECT s.*,m.revision AS member_revision,m.joined_at,m.conversation_ref FROM agent_shared_sessions s
     JOIN agent_shared_session_members m ON m.agent_user_id=s.agent_user_id AND m.session_id=s.id
     JOIN agent_shared_session_messages link ON link.agent_user_id=s.agent_user_id AND link.session_id=s.id AND link.interaction_id=$4
     WHERE s.agent_user_id=$1 AND s.id=$2 AND s.space_key=$3 AND m.actor_ref=$5 AND m.state='joined'`,[agentId,binding.sessionId,a.key,anchor.id,origin.actorRef])).rows[0];
    if(!r||r.state!=='open'||new Date(r.expires_at)<=clock()||r.revision!==binding.sessionRevision||r.member_revision!==binding.memberRevision||r.conversation_ref!==origin.conversationRef)memoryFail('AGENT_SESSION_SOURCE_CHANGED',409);
    session={sessionId:r.id,title:r.title,revision:r.revision,expiresAt:iso(r.expires_at)};
    scopeKey=stableHash({agentId,sessionId:r.id,actorRef:origin.actorRef,memberRevision:r.member_revision});revision={session:r.revision,member:r.member_revision};
    rows=(await c.query(`SELECT i.*,link.member_revision FROM agent_shared_session_messages link JOIN agent_interactions i ON i.id=link.interaction_id AND i.agent_user_id=link.agent_user_id
     JOIN agent_shared_session_members m ON m.agent_user_id=link.agent_user_id AND m.session_id=link.session_id AND m.actor_ref=link.actor_ref
     WHERE link.agent_user_id=$1 AND link.session_id=$2 AND i.kind='message' AND i.state='completed'
      AND i.channel=$3 AND i.created_at<$4 AND i.updated_at<$4 AND i.created_at>=$5 AND i.created_at>=$6 AND i.created_at>=$7
      AND i.created_at>=(SELECT viewer.joined_at FROM agent_shared_session_members viewer WHERE viewer.agent_user_id=$1 AND viewer.session_id=$2 AND viewer.actor_ref=$8)
      AND m.state='joined' AND m.revision=link.member_revision AND m.conversation_ref=i.conversation_ref AND i.input_sha256=link.input_sha256
     ORDER BY i.created_at DESC,i.id DESC LIMIT 30`,[agentId,r.id,origin.channel,anchor.created_at,r.joined_at,new Date(new Date(anchor.created_at).getTime()-SESSION_LIMITS.maxAgeSeconds*1000),new Date(clock().getTime()-SESSION_LIMITS.maxAgeSeconds*1000),origin.actorRef])).rows.reverse();
   }else{
    scopeKey=stableHash({agentId,channel:origin.channel,actorRef:origin.actorRef,conversationRef:origin.conversationRef});revision={memory:await memory.contextRevision(access)};
    rows=(await c.query(`SELECT * FROM agent_interactions i WHERE agent_user_id=$1 AND channel=$2 AND actor_ref=$3 AND conversation_ref=$4
     AND kind='message' AND state='completed' AND created_at<$5 AND updated_at<$5 AND created_at>=$6 AND created_at>=$7
     AND input_json->'messageV2'->>'sharedSession' IS NULL AND input_json->'messageV2'->>'sharedSessionControl' IS NULL
     ORDER BY created_at DESC,id DESC LIMIT 30`,[agentId,origin.channel,origin.actorRef,origin.conversationRef,anchor.created_at,new Date(new Date(anchor.created_at).getTime()-SESSION_LIMITS.maxAgeSeconds*1000),new Date(clock().getTime()-SESSION_LIMITS.maxAgeSeconds*1000)])).rows.reverse();
   }
   // Read lifecycle controls from the existing authority. This never grants
   // access to another user's preference values or research/task results.
   const controls=(await c.query("SELECT scope_json,reference_json,revision,state FROM agent_memory_entries WHERE agent_user_id=$1 AND kind='conversation' AND reference_json->>'interactionId'=ANY($2::text[])",[agentId,rows.map(r=>r.id)])).rows;
   let visible=rows.filter(r=>!controls.some(e=>e.scope_json.channel===r.channel&&e.scope_json.actorRef===r.actor_ref&&e.scope_json.conversationRef===r.conversation_ref&&e.reference_json.interactionId===r.id));
   const lineageRows=[];
   if(session&&visible.length){
    // A generated reply may repeat another member's source. Follow the frozen
    // source graph before exposing that reply, including sources outside the
    // thirty displayed turns. Withdrawal must invalidate transitive echoes.
    const graph=new Map(),visited=new Set();let pending=visible.map(r=>r.id);
    while(pending.length){
     check();const ids=[...new Set(pending)].filter(id=>!visited.has(id));pending=[];
     if(!ids.length)break;if(visited.size+ids.length>512)memoryFail('AGENT_SESSION_LINEAGE_LIMIT',503);
     ids.forEach(id=>visited.add(id));
     const batch=(await c.query(`SELECT i.*,run.input_json->'contextV2' AS lineage_context,
      (extract(epoch FROM i.created_at)*1000000)::bigint::text AS lineage_started_micros,
      (extract(epoch FROM i.updated_at)*1000000)::bigint::text AS lineage_finished_micros FROM agent_interactions i
      JOIN agent_shared_session_messages link ON link.agent_user_id=i.agent_user_id AND link.interaction_id=i.id
      JOIN agent_shared_session_members member ON member.agent_user_id=link.agent_user_id AND member.session_id=link.session_id AND member.actor_ref=link.actor_ref
      JOIN agent_shared_session_members viewer ON viewer.agent_user_id=link.agent_user_id AND viewer.session_id=link.session_id AND viewer.actor_ref=$7
      LEFT JOIN agent_runs run ON run.id=i.run_id AND run.agent_user_id=i.agent_user_id
      WHERE i.agent_user_id=$1 AND link.session_id=$2 AND i.id=ANY($3::uuid[]) AND i.kind='message' AND i.state='completed'
       AND i.channel=$4 AND i.created_at<$5 AND i.updated_at<$5 AND i.created_at>=$6 AND i.created_at>=viewer.joined_at
       AND member.state='joined' AND member.revision=link.member_revision AND member.conversation_ref=i.conversation_ref AND i.input_sha256=link.input_sha256
       AND NOT EXISTS(SELECT 1 FROM agent_memory_entries control WHERE control.agent_user_id=i.agent_user_id AND control.kind='conversation'
        AND control.scope_json->>'channel'=i.channel AND control.scope_json->>'actorRef'=i.actor_ref AND control.scope_json->>'conversationRef'=i.conversation_ref
        AND control.reference_json->>'interactionId'=i.id::text)`,[agentId,session.sessionId,ids,origin.channel,anchor.created_at,new Date(Math.max(new Date(anchor.created_at).getTime(),clock().getTime())-SESSION_LIMITS.maxAgeSeconds*1000),origin.actorRef])).rows;
     for(const row of batch){
      const ctx=row.lineage_context,data=ctx?.conversationData;
      let dependencies=[],supported=!row.run_id;
      if(row.run_id&&data?.scope==='shared-topic'&&data.session?.sessionId===session.sessionId&&stableHash(data)===ctx.conversationDataSha256){
       dependencies=[...(data.summary?.items??[]),...(data.recent??[])].map(x=>({id:x.source?.recordId,hash:x.source?.contentSha256}));
       supported=dependencies.length<=SESSION_LIMITS.maxTurns&&dependencies.every(x=>interactionUuid(x.id)&&typeof x.hash==='string'&&/^[a-f0-9]{64}$/i.test(x.hash));
      }
      graph.set(row.id,{row,dependencies,supported});lineageRows.push(row);if(supported)pending.push(...dependencies.map(x=>x.id));
     }
    }
    const memo=new Map();
    const valid=(id,path=new Set())=>{
     if(memo.has(id))return memo.get(id);const item=graph.get(id);
     if(!item?.supported||path.has(id))return false;
     const next=new Set(path);next.add(id);
     const ok=item.dependencies.every(dep=>{const target=graph.get(dep.id)?.row;return target&&BigInt(target.lineage_finished_micros)<BigInt(item.row.lineage_started_micros)
      &&stableHash({inputSha256:target.input_sha256,request:target.input_json.message,reply:target.result_json.reply})===dep.hash&&valid(dep.id,next);});
     memo.set(id,ok);return ok;
    };
    visible=visible.filter(row=>valid(row.id));
   }
   return{anchor,origin,session,scopeKey,revision,rows:visible,lineageRows};
  });
  const authors=new Map([...data.rows,...data.lineageRows].map(row=>[row.actor_ref,row]));
  for(const row of authors.values()){
   const o=sessionSpace(row.origin_json).origin;
   if(o.channel!==origin.channel||(o.channel==='qq'&&(o.groupId!==origin.groupId||o.botId!==origin.botId)))memoryFail('AGENT_SESSION_SOURCE_INVALID',503);
   await interactionService.authorize(o);
   check();
  }
  await interactionService.authorize(origin);return data;
 }
 async function project(access,{materialize=false}={}){
  const deadline=Date.now()+8000,before=await read(access,deadline);
  const sources=before.rows.map(r=>{
   if(typeof r.input_json.message!=='string'||typeof r.result_json?.reply!=='string')memoryFail('AGENT_SESSION_SOURCE_INVALID',503);
   return{id:r.id,actor_ref:r.actor_ref,createdAt:iso(r.created_at),request:r.input_json.message,reply:r.result_json.reply,
    source:{store:'agent_interactions',recordId:r.id,contentSha256:stableHash({inputSha256:r.input_sha256,request:r.input_json.message,reply:r.result_json.reply})}};
  });
  const sourceExpiry=sources.length?Math.min(...sources.map(r=>Date.parse(r.createdAt)))+SESSION_LIMITS.maxAgeSeconds*1000:new Date(before.anchor.created_at).getTime()+SESSION_LIMITS.maxAgeSeconds*1000;
  const expiresAt=new Date(Math.min(sourceExpiry,before.session?Date.parse(before.session.expiresAt):Infinity)).toISOString();
  const summary=buildConversationSummary({scopeKey:before.scopeKey,revision:before.revision,sources,expiresAt,shared:Boolean(before.session)});
  const value={...summary,...(before.session?{session:before.session}:{}),summaryEnabled:summariesEnabled};
  if(!summariesEnabled){value.summary={...value.summary,items:[],sourceCount:0};}
  const after=await read(access,deadline);
  const token=d=>stableHash({scopeKey:d.scopeKey,revision:d.revision,session:d.session,rows:d.rows.map(r=>({id:r.id,input:r.input_sha256,result:r.result_json,actor:r.actor_ref}))});
  if(token(before)!==token(after))memoryFail('AGENT_SESSION_SOURCE_CHANGED',409);
  if(materialize&&summariesEnabled&&sources.length>SESSION_LIMITS.recentTurns&&Date.parse(expiresAt)>clock().getTime())await withTransaction(pool,async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[agentId+':summary:'+before.scopeKey]);
   if((await c.query('SELECT count(*)::int n FROM agent_conversation_summaries WHERE agent_user_id=$1 AND scope_key=$2',[agentId,before.scopeKey])).rows[0].n>=SESSION_LIMITS.cacheVersions)return;
   await c.query("INSERT INTO agent_conversation_summaries(agent_user_id,scope_key,fingerprint,algorithm,body_json,created_at,expires_at)VALUES($1,$2,$3,'source-excerpts-v1',$4,$5,$6)ON CONFLICT DO NOTHING",[agentId,before.scopeKey,summary.summaryRef,value,clock(),expiresAt]);
  });
  return value;
 }
 async function resolveQuote(access,message,limits){
  const target=message.replyTo,deny=reason=>({state:'forbidden',reason,reference:null});
  if(!sessions||message.requiredSharedQuoteVersion!==1||message.referenceResolution?.reason!=='shared-native-candidate'
   ||target?.agentId!==agentId||target.channel!=='qq'||target.actorRef===message.scope.actorRef
   ||target.conversationRef!==[message.spaceRef.botId,message.spaceRef.groupId,target.actorRef].join(':')||!['request','reply'].includes(target.reference?.part))return deny('shared-native-source-forbidden');
  // This is the same bounded, lifecycle- and lineage-filtered source set used
  // by the common projection. Never fall back to a foreign private memory read.
  const before=await read(access,Date.now()+8000),row=before.rows.find(r=>r.id===target.reference.interactionId&&r.actor_ref===target.actorRef&&r.conversation_ref===target.conversationRef);
  if(!before.session||before.session.sessionId!==message.sharedSession?.sessionId||!row)return deny('shared-native-source-unavailable');
  const request=target.reference.part==='request',text=request?row.input_json.message:row.result_json?.reply;
  if(typeof text!=='string')memoryFail('AGENT_SESSION_SOURCE_INVALID',503);
  const content={role:request?'user':'assistant',text},age=clock().getTime()-new Date(row.created_at).getTime();
  if(message.referenceResolution.sourceValueSha256!==stableHash(text))return{state:'missing',reason:'native-source-text-mismatch',reference:target.reference};
  if(age<0||age>limits.quoteMaxAgeSeconds*1000)return{state:'expired',reason:'quote-context-age-limit',reference:target.reference};
  if(Buffer.byteLength(JSON.stringify(content))>limits.maxQuoteBytes)return{state:'missing',reason:'quote-context-byte-limit',reference:target.reference};
  return{state:'resolved',reference:target.reference,content,contentSha256:stableHash(content),authority:'data-only',provenance:{store:'agent_interactions',recordId:row.id,
   field:request?'input_json.message':'result_json.reply',runId:row.run_id??null,parentInteractionId:null,createdAt:iso(row.created_at),inputSha256:request?row.input_sha256:null,
   sourceValueSha256:stableHash(text),sourceActorRef:row.actor_ref,sharedSessionId:before.session.sessionId,sharedSessionRevision:before.session.revision}};
 }
 return Object.freeze({agentId,project,resolveQuote,sharedQuoteVersion:sessions?1:0});
}
