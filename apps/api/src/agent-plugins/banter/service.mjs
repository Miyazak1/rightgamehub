import {interactionId} from '../../agent-interaction-contracts.mjs';
import {memoryFail,freezeMemory,memoryExact} from '../../agent-memory-readonly-contracts.mjs';
import {normalizeQQMessageProbe} from '../../agent-channel-message-contracts.mjs';
import {sessionSpace} from '../../agent-shared-session-contracts.mjs';
import {withAgentMemoryReadOnly} from '../../agent-memory-readonly-transaction.mjs';
import {withTransaction} from '../../database.mjs';
import {stableHash} from '../../researcher-qa-protocol/stable-json.mjs';
import {BANTER_PLUGIN,BANTER_LIMITS,BANTER_STYLE,parseBanterControl,normalizeModeBinding,naturalBanterDecision} from './contracts.mjs';

const help='轻松斗嘴：@我发送“开启斗嘴”或“我也来”，本人参加后短时间内可直接接话，不必反复 @。发送“停嘴”或“不玩了”即可退出；开启者停嘴会关闭本轮。十分钟到期，闲置九十秒停止自动接话，每轮最多二十四次回复。原白名单、权限和预算继续有效。';
const access=row=>({origin:row.origin_json,interactionId:row.id});
export function createBanterModeService({pool,interactionService,sessions,assertAvailable,clock=()=>new Date()}){
 const agentId=interactionService.agentId;
 if(sessions?.agentId!==agentId||typeof assertAvailable!=='function')memoryFail('AGENT_MODE_CONFIG_REQUIRED',503);
 const available=()=>{try{assertAvailable();return true;}catch{return false;}};
 const requireAvailable=()=>{if(!available())memoryFail('AGENT_MODE_DISABLED',409);};
 const locked=(c,key)=>c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[agentId+':shared-space:'+key]);
 const read=action=>withAgentMemoryReadOnly(pool,action);
 async function current(origin,c=null){
  const a=sessionSpace(origin);await interactionService.authorize(a.origin,{capability:'banter'});
  const run=db=>db.query(`SELECT m.*,s.owner_ref,s.revision AS session_revision,s.expires_at,s.state AS session_state,
   p.state AS participation,p.revision AS member_revision,p.conversation_ref
   FROM agent_session_modes m JOIN agent_shared_sessions s ON s.agent_user_id=m.agent_user_id AND s.id=m.session_id
   LEFT JOIN agent_shared_session_members p ON p.agent_user_id=m.agent_user_id AND p.session_id=m.session_id AND p.actor_ref=$3
   WHERE m.agent_user_id=$1 AND m.space_key=$2 AND m.state='active' ORDER BY m.created_at DESC LIMIT 1`,[agentId,a.key,a.origin.actorRef]);
  return(c?await run(c):await read(run)).rows[0]??null;
 }
 const live=m=>m&&m.state==='active'&&m.session_state==='open'&&new Date(m.expires_at)>clock();
 const binding=m=>normalizeModeBinding({schemaVersion:'agent-mode-binding-v1',plugin:BANTER_PLUGIN,sessionId:m.session_id,revision:m.revision});
 async function probe(origin,input){
  requireAvailable();if(!memoryExact(input,['schemaVersion','message','source'])||input.schemaVersion!=='agent-banter-probe-v1'||typeof input.message!=='string'||Buffer.byteLength(input.message)>BANTER_LIMITS.inputBytes)memoryFail('AGENT_MODE_PROBE_INVALID');
  const source=normalizeQQMessageProbe(origin,input.source);
  const m=await current(origin),member=live(m)&&m.participation==='joined'&&m.conversation_ref===origin.conversationRef;
  const allowed=member&&(parseBanterControl(input.message)?.operation==='stop'||naturalBanterDecision({text:input.message,active:true,participant:true,ageSeconds:(clock()-new Date(m.last_activity_at))/1000,turns:m.turn_count,mentions:source.mentions,botId:origin.botId,replyMessageId:source.replyMessageId}));
  return{schemaVersion:'agent-mode-probe-receipt-v1',allowed:Boolean(allowed),modeBinding:allowed?binding(m):null};
 }
 async function verifyNaturalSource(origin,text,source){
  requireAvailable();const result=await probe(origin,{schemaVersion:'agent-banter-probe-v1',message:text,source:Object.fromEntries(Object.entries({...source,schemaVersion:'qq-message-probe-v1'}).filter(([k])=>k!=='modeBinding'))});
  if(!result.allowed||stableHash(result.modeBinding)!==stableHash(source.modeBinding))memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
 }
 async function prepare(origin,input){
  const o=sessionSpace(origin).origin;if(o.channel!=='qq')return{};
  if(parseBanterControl(input.message)){await interactionService.authorize(o,{capability:'banter'});requireAvailable();return{banterControl:1,sharedSessionControl:1};}
  const source=input.messageV2?.channelSource,natural=source?.schemaVersion==='qq-message-source-v3';
  if(!available()){if(natural)memoryFail('AGENT_MODE_DISABLED',409);return{};}
  let m;
  try{m=await current(o);}catch(error){if(!natural&&error.code==='AGENT_INTERACTION_CHANNEL_DENIED')return{};throw error;}
  if(!source||!live(m)||!naturalBanterDecision({text:input.message,active:true,participant:m.participation==='joined'&&m.conversation_ref===o.conversationRef,ageSeconds:(clock()-new Date(m.last_activity_at))/1000,turns:m.turn_count,mentions:source.mentions,botId:o.botId,replyMessageId:source.replyMessageId})){if(natural)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);return{};}
  if(natural&&stableHash(source.modeBinding)!==stableHash(binding(m)))memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
  if(input.messageV2.sharedSession?.sessionId!==m.session_id)memoryFail('AGENT_MODE_SESSION_REQUIRED',409);
  return{modeBinding:binding(m),requiredConversationVersion:5};
 }
 async function bindAccepted(c,row){
  if(!row.input_json.messageV2?.modeBinding)return;
  requireAvailable();const b=normalizeModeBinding(row.input_json.messageV2.modeBinding),a=sessionSpace(row.origin_json);
  await locked(c,a.key);const m=await current(a.origin,c);
  if(!live(m)||m.session_id!==b.sessionId||m.revision!==b.revision||m.participation!=='joined'||m.conversation_ref!==a.origin.conversationRef)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
  if(m.turn_count>=BANTER_LIMITS.turns)memoryFail('AGENT_MODE_TURN_LIMIT',429);
  const pending=(await c.query(`SELECT 1 FROM agent_session_mode_turns t JOIN agent_interactions i ON i.id=t.interaction_id WHERE t.agent_user_id=$1 AND t.session_id=$2 AND i.state IN ('queued','running','waiting') LIMIT 1`,[agentId,b.sessionId])).rows.length;
  if(pending)memoryFail('AGENT_MODE_BUSY',429);
  await c.query('INSERT INTO agent_session_mode_turns(agent_user_id,session_id,interaction_id,mode_revision,input_sha256,created_at)VALUES($1,$2,$3,$4,$5,$6)',[agentId,b.sessionId,row.id,b.revision,row.input_sha256,row.created_at]);
  await c.query('UPDATE agent_session_modes SET turn_count=turn_count+1,last_activity_at=$3 WHERE agent_user_id=$1 AND session_id=$2',[agentId,b.sessionId,clock()]);
 }
 async function validate(accessValue,projection){
  if(!projection.message?.modeBinding)return projection;
  requireAvailable();const b=normalizeModeBinding(projection.message.modeBinding),m=await current(accessValue.origin);
  if(!live(m)||m.session_id!==b.sessionId||m.revision!==b.revision||m.participation!=='joined'||m.conversation_ref!==accessValue.origin.conversationRef||projection.message.sharedSession?.sessionId!==b.sessionId)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
  const t=await read(async c=>(await c.query('SELECT mode_revision,input_sha256 FROM agent_session_mode_turns WHERE agent_user_id=$1 AND interaction_id=$2 AND session_id=$3',[agentId,accessValue.interactionId,b.sessionId])).rows[0]);
  if(!t||t.mode_revision!==b.revision||t.input_sha256!==projection.message.sourceRef.inputSha256)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
  return freezeMemory({...projection,presentationStyle:BANTER_STYLE,presentationStyleSha256:stableHash(BANTER_STYLE)});
 }
 async function execute(row){
  const p=parseBanterControl(row.input_json.message);if(row.channel!=='qq'||row.input_json.messageV2?.banterControl!==1||!p)return null;requireAvailable();
  await interactionService.authorize(row.origin_json,{capability:'banter'});
  const saved=await read(async c=>(await c.query('SELECT input_sha256,result_json FROM agent_session_mode_controls WHERE agent_user_id=$1 AND interaction_id=$2',[agentId,row.id])).rows[0]);
  if(saved){if(saved.input_sha256!==row.input_sha256)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);await interactionService.authorize(row.origin_json);return saved.result_json;}
  const a=access(row),m=await current(row.origin_json),requestId=interactionId([row.id,'mode-control',BANTER_PLUGIN]);
  const save=async(result,c=pool)=>{const persisted=(await c.query('INSERT INTO agent_session_mode_controls(agent_user_id,interaction_id,input_sha256,result_json,created_at)VALUES($1,$2,$3,$4,$5)ON CONFLICT DO NOTHING RETURNING result_json',[agentId,row.id,row.input_sha256,result,clock()])).rows[0];if(persisted)return persisted.result_json;const prior=(await c.query('SELECT input_sha256,result_json FROM agent_session_mode_controls WHERE agent_user_id=$1 AND interaction_id=$2',[agentId,row.id])).rows[0];if(prior.input_sha256!==row.input_sha256)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);return prior.result_json;};
  if(p.operation==='status')return save({reply:help,modeControl:{schemaVersion:'agent-mode-control-v1',operation:'status'}});
  let command;
  if(p.operation==='start'||p.operation==='join'){
   if(live(m)){
    if(m.participation==='joined'&&m.conversation_ref===row.conversation_ref)return withTransaction(pool,async c=>{
     await locked(c,sessionSpace(row.origin_json).key);
     const prior=(await c.query('SELECT input_sha256,result_json FROM agent_session_mode_controls WHERE agent_user_id=$1 AND interaction_id=$2',[agentId,row.id])).rows[0];
     if(prior){if(prior.input_sha256!==row.input_sha256)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);return prior.result_json;}
     const active=await current(row.origin_json,c);if(!live(active)||active.session_id!==m.session_id||active.participation!=='joined'||active.conversation_ref!==row.conversation_ref)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
     if(active.turn_count>=BANTER_LIMITS.turns)return save({reply:'本轮回复次数已用完，不再自动接话。可发送“停嘴”；新一轮仍受原预算限制。',modeControl:{schemaVersion:'agent-mode-control-v1',operation:'exhausted',binding:binding(active)}},c);
     await c.query('UPDATE agent_session_modes SET last_activity_at=$3 WHERE agent_user_id=$1 AND session_id=$2',[agentId,m.session_id,clock()]);
     return save({reply:'已经接招了，直接说就行；随时可以停嘴。',modeControl:{schemaVersion:'agent-mode-control-v1',operation:'already-joined',binding:binding(active)}},c);
    });
    command={schemaVersion:'agent-session-command-v1',requestId,operation:'join',sessionId:m.session_id,expectedRevision:m.session_revision};
   }else command={schemaVersion:'agent-session-command-v1',requestId,operation:'create',expectedRevision:0,title:'轻松斗嘴',lifetimeSeconds:BANTER_LIMITS.lifetimeSeconds};
  }else{
   if(!live(m)||m.participation!=='joined')return save({reply:'已经收手，不再自动接话。原历史保留。',modeControl:{schemaVersion:'agent-mode-control-v1',operation:'inactive'}});
   command={schemaVersion:'agent-session-command-v1',requestId,operation:m.owner_ref===row.actor_ref?'close':'leave',sessionId:m.session_id,expectedRevision:m.session_revision};
  }
  const reply=['close','leave'].includes(command.operation)?'收手了，本轮不再向你自动接话。原历史保留。':'接招！直接说就行，不用反复 @；随时说“停嘴”。'+(command.operation==='create'?' 本轮十分钟到期。':'');
  const resultFor=receipt=>({reply,modeControl:{schemaVersion:'agent-mode-control-v1',operation:command.operation,command,receipt}});
  const receipt=await sessions.execute(a,command,{onApplied:async(c,r,scope)=>{
   if(command.operation==='create'){
    const existing=await current(row.origin_json,c);if(live(existing))memoryFail('AGENT_MODE_BUSY',409);
    await c.query("UPDATE agent_session_modes SET state='closed',revision=revision+1 WHERE agent_user_id=$1 AND space_key=$2 AND state='active'",[agentId,scope.key]);
    await c.query("INSERT INTO agent_session_modes(agent_user_id,session_id,space_key,plugin_id,plugin_version,state,last_activity_at,created_at)VALUES($1,$2,$3,$4,$5,'active',$6,$6)",[agentId,r.sessionId,scope.key,BANTER_PLUGIN.id,BANTER_PLUGIN.version,clock()]);
   }else if(command.operation==='close')await c.query("UPDATE agent_session_modes SET state='closed',revision=revision+1 WHERE agent_user_id=$1 AND session_id=$2 AND state='active'",[agentId,r.sessionId]);
   await save(resultFor({...r,replayed:false}),c);
  }});
  return save(resultFor(receipt));
 }
 async function validateControl(row,result){
  requireAvailable();if(row.channel!=='qq'||row.input_json.messageV2?.banterControl!==1||!parseBanterControl(row.input_json.message)||result?.modeControl?.schemaVersion!=='agent-mode-control-v1')memoryFail('AGENT_MODE_RECEIPT_INVALID',403);
  const saved=await read(async c=>(await c.query('SELECT input_sha256,result_json FROM agent_session_mode_controls WHERE agent_user_id=$1 AND interaction_id=$2',[agentId,row.id])).rows[0]);if(!saved||saved.input_sha256!==row.input_sha256||stableHash(saved.result_json)!==stableHash(result))memoryFail('AGENT_MODE_RECEIPT_INVALID',403);
  if(result.modeControl.command)return sessions.verifyReceipt(access(row),result.modeControl.command,result.modeControl.receipt);
  if(['already-joined','exhausted','inactive'].includes(result.modeControl.operation)){
   const m=await current(row.origin_json),joined=live(m)&&m.participation==='joined'&&m.conversation_ref===row.conversation_ref;
   if(result.modeControl.operation==='inactive'?joined:!joined||stableHash(binding(m))!==stableHash(result.modeControl.binding))memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
   if(result.modeControl.operation==='already-joined'&&(clock()-new Date(m.last_activity_at))/1000>BANTER_LIMITS.idleSeconds)memoryFail('AGENT_MODE_SOURCE_CHANGED',409);
  }
  await interactionService.authorize(row.origin_json);return true;
 }
 return Object.freeze({agentId,available,prepare,bindAccepted,validate,execute,validateControl,current,binding,live,probe,verifyNaturalSource});
}
