import {randomUUID} from 'node:crypto';
import {withTransaction} from './database.mjs';
import {normalizeInteractionOrigin,interactionUuid} from './agent-interaction-contracts.mjs';
import {PostgresAgentInteractionRepository} from './agent-interaction-repository.mjs';
import {withAgentMemoryReadOnly} from './agent-memory-readonly-transaction.mjs';
import {memoryExact,memoryFail,freezeMemory} from './agent-memory-readonly-contracts.mjs';
import {normalizeMemoryCommand} from './agent-memory-management-contracts.mjs';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
import {buildEditorialSelectionMemory} from './agent-editorial-memory-repository.mjs';

const json=v=>JSON.stringify(v),iso=v=>v?.toISOString?.()??v;
const stateView=r=>({memoryId:r.memory_id,kind:r.kind,revision:r.revision,state:r.state,expiresAt:iso(r.expires_at),sourceReference:r.reference_json??null,
 recallStopped:['revoked','forgotten'].includes(r.state),physicalContentDeleted:false});
export function createAgentMemoryManagementService({pool,interactionService,baseMemoryService,clock=()=>new Date()}={}){
 const agentId=interactionService?.agentId;
 if(!interactionUuid(agentId)||baseMemoryService?.agentId!==agentId||!pool?.connect)memoryFail('AGENT_MEMORY_MANAGEMENT_CONFIG_REQUIRED',503);
 async function authorize(access){
  if(memoryExact(access,['origin','interactionId'])&&interactionUuid(access.interactionId)){
   const origin=normalizeInteractionOrigin(access.origin),identity=await interactionService.authorize(origin);
   if(identity.agent.id!==agentId)memoryFail('AGENT_MEMORY_AGENT_MISMATCH',403);
   const scope={agentId,visibility:'participant',channel:origin.channel,actorRef:origin.actorRef,conversationRef:origin.conversationRef};
   await withAgentMemoryReadOnly(pool,async c=>{await source(c,access.interactionId,origin);});
   return{scope,key:stableHash(scope),origin,authority:{kind:'participant',origin,interactionId:access.interactionId}};
  }
  if(!memoryExact(access,['actor'])||!memoryExact(access.actor,['userId','profile'])||!interactionUuid(access.actor.userId))memoryFail('AGENT_MEMORY_ACCESS_INVALID');
  await withAgentMemoryReadOnly(pool,async c=>{const repo=new PostgresAgentInteractionRepository(c);await repo.agent(agentId);await repo.operator(access.actor,agentId);});
  const scope={agentId,visibility:'operator'};return{scope,key:stableHash(scope),authority:{kind:'operator',userId:access.actor.userId}};
 }
 async function source(c,id,origin){
  const r=(await c.query("SELECT id,agent_user_id,channel,actor_ref,conversation_ref,input_json,input_sha256 FROM agent_interactions WHERE id=$1 AND agent_user_id=$2 AND kind='message'",[id,agentId])).rows[0];
  if(!r||r.channel!==origin.channel||r.actor_ref!==origin.actorRef||r.conversation_ref!==origin.conversationRef)memoryFail('AGENT_MEMORY_NOT_FOUND',404);
  return r;
 }
 async function rows(c,key){return(await c.query(`SELECT e.*,v.value,v.source_json,v.source_sha256 FROM agent_memory_entries e
   LEFT JOIN agent_memory_preference_versions v ON v.agent_user_id=e.agent_user_id AND v.memory_id=e.memory_id AND v.revision=e.content_revision
   WHERE e.agent_user_id=$1 AND e.scope_key=$2 ORDER BY e.memory_id LIMIT 201`,[agentId,key])).rows;}
 const token=rs=>stableHash(rs.map(r=>({id:r.memory_id,revision:r.revision,state:r.state,expiresAt:iso(r.expires_at)})));
 const blocked=(rs,ref)=>rs.some(r=>r.kind!=='preference'&&(r.kind==='conversation'&&ref.kind==='conversation'
  ?r.reference_json.interactionId===ref.interactionId:stableHash(r.reference_json)===stableHash(ref)));
 async function inspect(access){const a=await authorize(access),rs=await withAgentMemoryReadOnly(pool,c=>rows(c,a.key));if(rs.length>200)memoryFail('AGENT_MEMORY_SCOPE_LIMIT',503);return{a,rs,revisionToken:token(rs)};}
 async function execute(rawAccess,rawCommand){
  const access=structuredClone(rawAccess),command=normalizeMemoryCommand(rawCommand),a=await authorize(access),now=clock();
  if(!Number.isFinite(now.getTime()))memoryFail('AGENT_MEMORY_CLOCK_INVALID');
  if(['propose','correct'].includes(command.operation)&&(!a.origin||command.sourceInteractionId!==access.interactionId))memoryFail('AGENT_MEMORY_DIRECT_SOURCE_REQUIRED',403);
  let legacy=null;
  if(command.reference){
   if((command.reference.kind==='conversation')!==Boolean(a.origin))memoryFail('AGENT_MEMORY_SCOPE_DENIED',403);
   const snap=await baseMemoryService.read(access,{kind:command.reference.kind,reference:command.reference});
   if(snap.records.length!==1)memoryFail('AGENT_MEMORY_NOT_FOUND',404);legacy=snap.records[0];
  }
  return withTransaction(pool,async c=>{
   if(!(await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS locked',[agentId+':memory:'+a.key])).rows[0].locked)memoryFail('AGENT_MEMORY_BUSY',409);
   const digest=stableHash(command),prior=(await c.query('SELECT request_sha256,receipt_json FROM agent_memory_control_events WHERE agent_user_id=$1 AND scope_key=$2 AND request_id=$3',[agentId,a.key,command.requestId])).rows[0];
   if(prior){if(prior.request_sha256!==digest)memoryFail('AGENT_MEMORY_REQUEST_CONFLICT',409);await authorize(access);return{...prior.receipt_json,replayed:true};}
   if(command.expiresAt&&Date.parse(command.expiresAt)<=now.getTime())memoryFail('AGENT_MEMORY_EXPIRY_INVALID');
   const referenceKey=command.reference?stableHash(command.reference):null;
   let row=(await c.query(`SELECT * FROM agent_memory_entries WHERE agent_user_id=$1 AND scope_key=$2 AND
    (($3::uuid IS NOT NULL AND memory_id=$3) OR ($4::text IS NOT NULL AND reference_key=$4)) FOR UPDATE`,[agentId,a.key,command.memoryId??null,referenceKey])).rows[0];
   if(!row&&command.operation!=='propose'&&!legacy)memoryFail('AGENT_MEMORY_NOT_FOUND',404);
   if((row?.revision??0)!==command.expectedRevision)memoryFail('AGENT_MEMORY_REVISION_CONFLICT',409);
   if(row&&(['forgotten','revoked'].includes(row.state)&&!(row.state==='revoked'&&command.operation==='forget')))memoryFail('AGENT_MEMORY_TERMINAL',409);
   const id=row?.memory_id??randomUUID(),revision=(row?.revision??0)+1;
   let value=null,sourceJson=null,sourceSha=null,state;
   if(['propose','correct'].includes(command.operation)){
    if(row&&row.kind!=='preference')memoryFail('AGENT_MEMORY_DOMAIN_IMMUTABLE',409);
    const accepted=await source(c,command.sourceInteractionId,a.origin);
    if(!accepted.input_json.message.includes(command.value))memoryFail('AGENT_MEMORY_SOURCE_QUOTE_REQUIRED',400);
    value=command.value;sourceJson={kind:'conversation',interactionId:accepted.id,part:'request'};
    if(blocked(await rows(c,a.key),sourceJson))memoryFail('AGENT_MEMORY_SOURCE_REVOKED',409);
    sourceSha=stableHash({id:accepted.id,inputSha256:accepted.input_sha256});state='proposed';
   }else if(command.operation==='confirm'){
    if(row?.kind!=='preference'||row.state!=='proposed')memoryFail('AGENT_MEMORY_CONFIRMATION_STATE',409);
    if(row.expires_at&&new Date(row.expires_at)<=now)memoryFail('AGENT_MEMORY_EXPIRED',409);
    const version=(await c.query('SELECT source_json FROM agent_memory_preference_versions WHERE agent_user_id=$1 AND memory_id=$2 AND revision=$3',[agentId,id,row.content_revision])).rows[0];
    if(blocked(await rows(c,a.key),version.source_json))memoryFail('AGENT_MEMORY_SOURCE_REVOKED',409);state='active';
   }else state=command.operation==='forget'?'forgotten':'revoked';
   if(!row){
    if((await c.query('SELECT count(*)::int AS n FROM agent_memory_entries WHERE agent_user_id=$1 AND scope_key=$2',[agentId,a.key])).rows[0].n>=200)memoryFail('AGENT_MEMORY_SCOPE_LIMIT',409);
    row=(await c.query(`INSERT INTO agent_memory_entries(agent_user_id,memory_id,scope_key,scope_json,kind,reference_json,reference_key,revision,content_revision,state,expires_at,created_at,updated_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) RETURNING *`,[agentId,id,a.key,json(a.scope),legacy?.kind??'preference',legacy?json(command.reference):null,referenceKey??'preference:'+id,revision,value?revision:null,state,command.expiresAt??null,now])).rows[0];
   }else row=(await c.query('UPDATE agent_memory_entries SET revision=$4,content_revision=$5,state=$6,expires_at=$7,updated_at=$8 WHERE agent_user_id=$1 AND scope_key=$2 AND memory_id=$3 RETURNING *',[agentId,a.key,id,revision,value?revision:row.content_revision,state,value?command.expiresAt??null:row.expires_at,now])).rows[0];
   if(value!==null)await c.query('INSERT INTO agent_memory_preference_versions(agent_user_id,memory_id,revision,value,source_json,source_sha256,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)',[agentId,id,revision,value,json(sourceJson),sourceSha,now]);
   const receipt={schemaVersion:'agent-memory-command-receipt-v1',memoryId:id,operation:command.operation,appliedRevision:revision,appliedState:state,recallStopped:['revoked','forgotten'].includes(state),physicalContentDeleted:false};
   await c.query('INSERT INTO agent_memory_control_events(agent_user_id,scope_key,memory_id,request_id,request_sha256,operation,revision,receipt_json,authority_json,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[agentId,a.key,id,command.requestId,digest,command.operation,revision,json(receipt),json(a.authority),now]);
   await authorize(access);return{...receipt,replayed:false};
  });
 }
 async function list(rawAccess){const access=structuredClone(rawAccess),s=await inspect(access),after=await inspect(access);if(s.revisionToken!==after.revisionToken)memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);return freezeMemory({schemaVersion:'agent-memory-management-view-v1',revisionToken:s.revisionToken,items:s.rs.map(r=>({...stateView(r),...(r.kind==='preference'&&!['forgotten','revoked'].includes(r.state)?{value:r.value,source:r.source_json}:{})}))});}
 async function preferences(rawAccess){
  const access=structuredClone(rawAccess);
  const s=await inspect(access);if(!s.a.origin)memoryFail('AGENT_MEMORY_SCOPE_DENIED',403);
  const result=await withAgentMemoryReadOnly(pool,async c=>{
   const out=[];for(const r of s.rs){if(r.kind!=='preference'||r.state!=='active'||(r.expires_at&&new Date(r.expires_at)<=clock())||blocked(s.rs,r.source_json))continue;
    const accepted=await source(c,r.source_json.interactionId,s.a.origin);if(stableHash({id:accepted.id,inputSha256:accepted.input_sha256})!==r.source_sha256)memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);
    out.push({...stateView(r),value:r.value,source:r.source_json,sourceSha256:r.source_sha256,authority:'user-stated-data-only'});
   }return out;
  });
  const after=await inspect(access);if(after.revisionToken!==s.revisionToken)memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);
  return freezeMemory({schemaVersion:'agent-memory-preferences-v1',revisionToken:s.revisionToken,items:result});
 }
 const governed=Object.freeze({agentId,async read(rawAccess,rawRequest){
  const access=structuredClone(rawAccess),request=structuredClone(rawRequest);
  const before=await inspect(access),snap=await baseMemoryService.read(access,request);
  const records=snap.records.filter(r=>!blocked(before.rs,r.reference)),after=await inspect(access);
  if(before.revisionToken!==after.revisionToken)memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);
  // Rebuild the compatibility history from complete remaining turns.
  const history=records.map(r=>({role:r.content.role,content:r.content.text,...(r.content.role==='assistant'?{requestId:r.provenance.recordId}:{})}));
  let compatibility=snap.compatibility;
  if(snap.kind==='conversation'&&compatibility)compatibility={history};
  if(snap.kind==='editorial'&&compatibility){
   const original=compatibility.snapshot,items=original.items.filter(x=>records.some(r=>r.reference.subjectKind===x.subjectKind&&r.reference.subjectKey===x.subjectKey));
   compatibility={snapshot:{...original,items,previousRepositoryUrls:items.filter(x=>x.subjectKind==='project'&&x.permanentMainExclusion).map(x=>x.payload.repositoryUrl).filter(Boolean),selectionMemory:buildEditorialSelectionMemory(items,{capturedAt:original.selectionMemory.capturedAt})}};
  }
  return freezeMemory({...snap,records,compatibility,governance:{revisionToken:before.revisionToken,suppressedRecords:snap.records.length-records.length}});
 }});
 async function binding(rawAccess){const access=structuredClone(rawAccess),a=await authorize(access);return freezeMemory({agentId,scopeKey:a.key,authority:a.authority});}
 async function contextRevision(rawAccess){
  const access=structuredClone(rawAccess);
  const s=await inspect(access);if(!s.a.origin)memoryFail('AGENT_MEMORY_SCOPE_DENIED',403);
  if(blocked(s.rs,{kind:'conversation',interactionId:access.interactionId,part:'request'}))memoryFail('AGENT_MEMORY_SOURCE_REVOKED',409);
  return s.revisionToken;
 }
 async function explain(rawAccess,memoryId){
  const access=structuredClone(rawAccess);
  if(!interactionUuid(memoryId))memoryFail('AGENT_MEMORY_REFERENCE_INVALID');
  const s=await inspect(access),row=s.rs.find(r=>r.memory_id===memoryId);if(!row)memoryFail('AGENT_MEMORY_NOT_FOUND',404);
  const events=await withAgentMemoryReadOnly(pool,async c=>(await c.query('SELECT operation,revision,receipt_json,created_at FROM agent_memory_control_events WHERE agent_user_id=$1 AND scope_key=$2 AND memory_id=$3 ORDER BY revision DESC LIMIT 101',[agentId,s.a.key,memoryId])).rows);
  const after=await inspect(access);if(after.revisionToken!==s.revisionToken)memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);
  return freezeMemory({schemaVersion:'agent-memory-explanation-v1',current:stateView(row),source:row.source_json??row.reference_json,sourceSha256:row.source_sha256??null,events:events.slice(0,100).map(e=>({operation:e.operation,revision:e.revision,receipt:e.receipt_json,at:iso(e.created_at)})),historyTruncated:events.length>100,physicalContentDeleted:false});
 }
 async function workspace(rawAccess){
  const access=structuredClone(rawAccess),before=await inspect(access),view=await list(access),sources=[];
  for(const kind of before.a.origin?['conversation']:['research','editorial']){
   const snapshot=await baseMemoryService.read(access,{kind});
   for(const record of snapshot.records)sources.push({kind,reference:record.reference,contentPreview:String(record.content?.text??JSON.stringify(record.content)).slice(0,1500),contentSha256:record.contentSha256,provenance:record.provenance});
  }
  const declaration=before.a.origin?await withAgentMemoryReadOnly(pool,async c=>{const s=await source(c,access.interactionId,before.a.origin);return{interactionId:s.id,text:s.input_json.message};}):null;
  if(before.revisionToken!==(await inspect(access)).revisionToken)memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);
  return freezeMemory({...view,sources,declaration,scope:before.a.origin?'conversation':'operator',limits:{entries:200,conversationTurns:4,research:20,editorial:200},physicalContentDeleted:false});
 }
 async function verifyReceipt(rawAccess,rawCommand,rawReceipt){
  const access=structuredClone(rawAccess),command=normalizeMemoryCommand(rawCommand),receipt=structuredClone(rawReceipt),a=await authorize(access),persistedReceipt={...receipt};delete persistedReceipt.replayed;
  await withAgentMemoryReadOnly(pool,async c=>{
   const e=(await c.query('SELECT request_sha256,receipt_json,authority_json FROM agent_memory_control_events WHERE agent_user_id=$1 AND scope_key=$2 AND request_id=$3',[agentId,a.key,command.requestId])).rows[0];
   if(!e||e.request_sha256!==stableHash(command)||stableHash(e.receipt_json)!==stableHash(persistedReceipt)||stableHash(e.authority_json)!==stableHash(a.authority))memoryFail('AGENT_MEMORY_RECEIPT_INVALID',403);
   const current=(await rows(c,a.key)).find(r=>r.memory_id===receipt.memoryId);
   if(!current||current.revision!==receipt.appliedRevision||current.state!==receipt.appliedState)memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);
   if(['active','proposed'].includes(current.state)&&current.expires_at&&new Date(current.expires_at)<=clock())memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);
  });
  await authorize(access);return true;
 }
 return Object.freeze({agentId,execute,list,workspace,explain,binding,contextRevision,preferences,verifyReceipt,governedMemoryService:governed});
}
