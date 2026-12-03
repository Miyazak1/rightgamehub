const assert=require('node:assert/strict'),{randomUUID,createHash}=require('node:crypto'),{createRequire}=require('node:module');
module.exports=async({t,fixture,db,repo,runtime,load,configure})=>{
 const {stableHash}=await load('researcher-qa-protocol/stable-json.mjs');
 async function setup({qq=false,providerGateway={},policyReadLimit=Infinity}={}){
  let f=await fixture(),offset=0,enabled=true,secondAllowed=true,policyReads=0;const clock=()=>new Date(Date.now()+offset);
  if(qq){const {createAgentInteractionService}=await load('agent-interaction-service.mjs');f={...f,interaction:createAgentInteractionService({repository:repo,agentId:f.agentId,readQQPolicy:async()=>{if(++policyReads>policyReadLimit)throw Object.assign(Error(),{code:'QQ_CONTROL_RATE_LIMIT'});return{agentId:f.agentId,botId:'3922489710',groupId:'905757031',allowedUsers:secondAllowed?['495469022','52399347']:['495469022'],enabled};}})};}
  const {assembly,ports}=await configure(f,providerGateway,true,{sharedSessionsEnabled:true,summariesEnabled:true,clock});
  async function send(text,origin=qq?f.qq():f.origin(),{reply='合成回复',control=false,model=false,quote=null}={}){
   const input=origin.channel==='qq'?{schemaVersion:'agent-channel-message-v2',requestId:randomUUID(),message:text,replyTo:quote?{agentId:f.agentId,channel:'qq',actorRef:quote.origin.actorRef,conversationRef:quote.origin.conversationRef,reference:{kind:'conversation',interactionId:quote.id,part:quote.part??'reply'}}:null,referenceResolution:quote?{state:'resolved',reason:quote.origin.actorRef===origin.actorRef?'native-source-mapped':'shared-native-candidate',nativeMessageId:'999999',sourceValueSha256:quote.hash??stableHash(quote.part==='request'?quote.row.input_json.message:quote.row.result_json.reply)}:null,source:{schemaVersion:'qq-message-source-v2',botId:origin.botId,groupId:origin.groupId,userId:origin.actorRef,messageId:origin.eventRef,mentions:[origin.botId],replyMessageId:quote?'999999':null}}:{schemaVersion:'agent-web-message-v2',requestId:origin.eventRef,conversationId:origin.conversationRef,message:text,replyTo:null};
   const receipt=origin.channel==='qq'?await assembly.channelService.qqReceive(origin,input):await assembly.channelService.webReceive({userId:origin.actorRef},input);
   const leased=await repo.claim(f.agentId,'message');assert.equal(leased.id,receipt.id);
   const result=control||model?await assembly.conversation(leased):{reply};await repo.settle(leased,{result});
   return{id:receipt.id,origin,input,access:{origin,interactionId:receipt.id},row:await repo.get(receipt.id),result};
  }
  const command=(operation,extra={})=>({schemaVersion:'agent-session-command-v1',requestId:randomUUID(),operation,expectedRevision:operation==='create'?0:1,...extra});
  const create=(a,extra={})=>assembly.sessions.execute(a.access,command('create',{title:'共同读书',...extra}));
  return{f,assembly,ports,clock,send,command,create,advance:ms=>offset+=ms,disable:()=>enabled=false,revokeSecond:()=>secondAllowed=false,policyReads:()=>policyReads};
 }
 const invariant=async f=>(await db.query(`SELECT json_build_object('grants',(SELECT json_agg(g ORDER BY id) FROM agent_capability_grants g WHERE agent_user_id=$1),
  'schedules',(SELECT json_agg(s ORDER BY id) FROM agent_schedules s WHERE agent_user_id=$1),'settings',(SELECT json_agg(b) FROM agent_blog_automation_settings b WHERE agent_user_id=$1),
  'participants',(SELECT json_agg(p ORDER BY channel,actor_ref) FROM agent_channel_participants p WHERE agent_user_id=$1)) value`,[f.agentId])).rows[0].value;
 await t.test('native cross-member quote resolves only a current shared source, with author and exact text provenance',async()=>{
  const x=await setup({qq:true}),{f,assembly,send,command}=x,other=()=>f.qq('52399347');
  const privateA=await send('PRIVATE BEFORE SHARED 3901'),a=await send('创建锚点'),b=await send('乙锚点',other()),room=await x.create(a);
  await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId,expectedRevision:room.revision}));
  const source=await send('共享原文 岩雀7041',{...f.qq()},{reply:'共享答复 溪桥8526'});
  const incoming=await send('只读被引用原文',other(),{quote:{...source,part:'request'}}),request=await assembly.context.assemble(incoming.access);
  assert.equal(request.quote.state,'resolved');assert.equal(request.quote.content.text,source.row.input_json.message);assert.equal(request.quote.provenance.sourceActorRef,source.origin.actorRef);
  assert.equal(request.quote.provenance.sharedSessionId,room.sessionId);assert.equal(request.message.requiredSharedQuoteVersion,1);assert.equal(assembly.context.sharedQuoteVersion,1);
  const outgoing=await send('只读被引用回复',other(),{quote:source}),reply=await assembly.context.assemble(outgoing.access);
  assert.equal(reply.quote.content.text,source.row.result_json.reply);assert.equal(reply.quote.authority,'data-only');assert.equal(reply.quote.provenance.sourceValueSha256,stableHash(source.row.result_json.reply));
  assert(!JSON.stringify(reply).includes('PRIVATE BEFORE SHARED'));assert.deepEqual(reply.preferenceData.items,[]);
  const mismatch=await send('伪造传输正文摘要',other(),{quote:{...source,hash:'0'.repeat(64)}});assert.equal((await assembly.context.assemble(mismatch.access)).quote.reason,'native-source-text-mismatch');
  const privateQuote=await send('引用另一个人的私人原文',other(),{quote:privateA}),blocked=await assembly.context.assemble(privateQuote.access);
  assert.equal(blocked.quote.state,'forbidden');assert(!JSON.stringify(blocked).includes('PRIVATE BEFORE SHARED'));
 });
 await t.test('cross-member quote is revoked with membership/lifecycle and cannot fall back to private read',async()=>{
  const x=await setup({qq:true}),{f,assembly,send,command}=x,other=()=>f.qq('52399347'),a=await send('甲锚点'),b=await send('乙锚点',other()),room=await x.create(a);
  const joined=await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId,expectedRevision:room.revision}));
  const source=await send('只能在有效话题读到的原文',{...f.qq()},{reply:'退出后不能从引用恢复'}),q=await send('共享跨人引用',other(),{quote:source}),before=await assembly.context.assemble(q.access);
  assert.equal(before.quote.state,'resolved');
  await assembly.sessions.execute(a.access,command('leave',{sessionId:room.sessionId,expectedRevision:joined.revision}));
  await assert.rejects(assembly.context.revalidate(q.access,before));
  const after=await send('退出后的全新引用',other(),{quote:source}),hidden=await assembly.context.assemble(after.access);assert.equal(hidden.quote.state,'forbidden');assert(!JSON.stringify(hidden).includes('退出后不能从引用恢复'));
  assert.equal((await repo.get(source.id)).result_json.reply,'退出后不能从引用恢复');
 });
 await t.test('source withdrawal and author revocation invalidate native cross-member quotes without rewriting originals',async()=>{
  for(const action of ['forget','revoke']){
   const x=await setup({qq:true}),{f,assembly,send,command}=x,other=()=>f.qq('52399347'),a=await send('甲'),b=await send('乙',other()),room=await x.create(a);
   await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId,expectedRevision:room.revision}));
   const source=await send('撤回来源',other(),{reply:'撤回后不可引用的答复'}),quote=await send('引用另一成员答复',f.qq(),{quote:source}),frozen=await assembly.context.assemble(quote.access);
   assert.equal(frozen.quote.state,'resolved');
   if(action==='forget'){const control=await send('记忆 帮助',other(),{control:true});await assembly.memory.execute(control.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',reference:{kind:'conversation',interactionId:source.id,part:'request'},expectedRevision:0});}else x.revokeSecond();
   await assert.rejects(assembly.context.revalidate(quote.access,frozen));
   const next=await send('全新引用请求',f.qq(),{quote:source});
   if(action==='revoke')await assert.rejects(assembly.context.assemble(next.access),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
   else{const current=await assembly.context.assemble(next.access);assert.equal(current.quote.state,'forbidden');assert(!JSON.stringify(current).includes('撤回后不可引用的答复'));}
   assert.equal((await repo.get(source.id)).result_json.reply,'撤回后不可引用的答复');
  }
 });
 await t.test('cross-member candidate cannot target another agent/group or use an executor without the quote feature',async()=>{
  const x=await setup({qq:true}),{f,assembly,send,command}=x,a=await send('甲'),b=await send('乙',f.qq('52399347')),room=await x.create(a);
  await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId,expectedRevision:room.revision}));
  const source=await send('同群来源'),quote=await send('跨人引用',f.qq('52399347'),{quote:source});
  for(const changed of[{...quote.input.replyTo,agentId:randomUUID()},{...quote.input.replyTo,conversationRef:'3922489710:905757032:495469022'},{...quote.input.replyTo,reference:{...quote.input.replyTo.reference,part:'task-reply',taskId:randomUUID()}}])await assert.rejects(assembly.channelService.qqReceive({...quote.origin,eventRef:String(Number(quote.origin.eventRef)+100000)}, {...quote.input,requestId:randomUUID(),source:{...quote.input.source,messageId:String(Number(quote.origin.eventRef)+100000)},replyTo:changed}),{code:'AGENT_CHANNEL_REFERENCE_INVALID'});
  const {createAgentConversationExecutor}=await load('agent-interaction-conversation.mjs'),legacy=createAgentConversationExecutor({repository:repo,service:f.interaction,ports:x.ports,practiceService:{},contextMode:'unified',contextService:{...assembly.context,sharedQuoteVersion:0}});
  await assert.rejects(legacy(quote.row),{code:'AGENT_SHARED_QUOTE_EXECUTOR_REQUIRED'});
 });
 await t.test('shared sessions require explicit invitations/joins and isolate private history, preferences and personal tools',async()=>{
  const x=await setup(),{f,assembly,send,create,command}=x,bOrigin=()=>f.origin(f.other,randomUUID()),a=await send('私人暗号 A。我喜欢简短回答'),b=await send('私人暗号 B',bOrigin());
  const pref=await assembly.memory.execute(a.access,f.proposal(a));await assembly.memory.execute(a.access,f.command('confirm',pref.memoryId,1));
  const before=await invariant(f),room=await create(a,{invitees:[f.other]}),prejoin=await send('加入前的共享内容');
  const foreign=await send('不受邀请的人',f.origin(f.owner));
  await assert.rejects(assembly.sessions.execute(foreign.access,command('join',{sessionId:room.sessionId,expectedRevision:room.revision})),{code:'AGENT_SESSION_NOT_FOUND'});
  const joined=await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId,expectedRevision:room.revision}));
  const bConv=b.origin.conversationRef,sharedB=await send('乙分享的内容',f.origin(f.other,bConv)),current=await send('甲问共同话题');
  const projection=await assembly.context.assemble(current.access);
  assert.deepEqual(projection.compatibility.history,[]);assert.deepEqual(projection.preferenceData.items,[]);
  const text=JSON.stringify(projection.conversationData);assert(text.includes('乙分享的内容'));assert(!text.includes('私人暗号'));assert.equal(projection.message.sharedSession.sessionId,room.sessionId);
  const bCurrent=await send('乙继续讨论',f.origin(f.other,bConv)),bp=await assembly.context.assemble(bCurrent.access);assert(!JSON.stringify(bp.conversationData).includes('加入前的共享内容'));
  const tools=await f.interaction.tools(current.row,{platformTools:{descriptions:[{name:'get_my_learning_data'}],execute:()=>assert.fail('personal data must not dispatch')},actor:{userId:f.user}});assert(!tools.descriptions.some(t=>t.name==='get_my_learning_data'));
  await assert.rejects(assembly.tools.invoke({binding:{kind:'interaction',interactionId:current.id},requestId:randomUUID(),name:'get_my_learning_data',args:{view:'summary'}}),{code:'AGENT_UNIFIED_TOOL_SCOPE_DENIED'});
  await assert.rejects(assembly.tools.invoke({binding:{kind:'interaction',interactionId:current.id},requestId:randomUUID(),name:'github_write_article',args:{topic:'不应因加入获得写作权'}}),{code:'AGENT_INTERACTION_INVOKE_DENIED'});
  assert.deepEqual(await invariant(f),before);assert.equal(joined.revision,2);assert.equal((await db.query('SELECT count(*)::int n FROM agent_shared_session_messages WHERE agent_user_id=$1 AND interaction_id=$2',[f.agentId,a.id])).rows[0].n,0);
  assert.equal((await assembly.sessions.list(b.access)).items[0].participation,'joined');
  const outsider=await setup(),otherAnchor=await outsider.send('另一个 Agent 的锚点');await assert.rejects(outsider.assembly.sessions.execute(otherAnchor.access,outsider.command('join',{sessionId:room.sessionId,expectedRevision:joined.revision})),{code:'AGENT_SESSION_NOT_FOUND'});
 });
 await t.test('session management has durable idempotency, owner-only CAS, safe switching and no history deletion',async()=>{
  const {f,assembly,send,command}=await setup(),a=await send('管理锚点'),b=await send('成员锚点',f.origin(f.other)),c=command('create',{title:'第一话题',invitees:[f.other]});
  const first=await assembly.sessions.execute(a.access,c),again=await assembly.sessions.execute(a.access,c);assert.equal(first.sessionId,again.sessionId);assert(again.replayed);
  await assert.rejects(assembly.sessions.execute(a.access,{...c,title:'同键不同话题'}),{code:'AGENT_SESSION_REQUEST_CONFLICT'});
  const joined=await assembly.sessions.execute(b.access,command('join',{sessionId:first.sessionId}));
  await assert.rejects(assembly.sessions.execute(b.access,command('close',{sessionId:first.sessionId,expectedRevision:joined.revision})),{code:'AGENT_SESSION_OWNER_REQUIRED'});
  const outcomes=await Promise.allSettled(['更名甲','更名乙'].map(title=>assembly.sessions.execute(a.access,command('rename',{sessionId:first.sessionId,expectedRevision:joined.revision,title}))));assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert(outcomes.some(r=>r.reason?.code==='AGENT_SESSION_REVISION_CONFLICT'));
  const msg=await send('第一话题消息'),snapshot=await assembly.context.assemble(msg.access);
  const second=await assembly.sessions.execute(a.access,command('create',{title:'第二话题'}));assert.notEqual(first.sessionId,second.sessionId);
  await assert.rejects(assembly.context.revalidate(msg.access,snapshot),{code:'AGENT_SESSION_SOURCE_CHANGED'});
  const memberships=(await db.query("SELECT session_id,state FROM agent_shared_session_members WHERE agent_user_id=$1 AND actor_ref=$2",[f.agentId,f.user])).rows;assert.equal(memberships.filter(m=>m.state==='joined').length,1);
  const stored=(await repo.get(msg.id));assert.equal(stored.input_json.message,'第一话题消息');
  await assert.rejects(db.query('DELETE FROM agent_shared_session_messages WHERE agent_user_id=$1',[f.agentId]));await assert.rejects(db.query("UPDATE agent_shared_session_events SET operation='close' WHERE agent_user_id=$1",[f.agentId]));
 });
 await t.test('session metadata controls have a bounded rate and idempotent receipts do not spend it again',async()=>{
  const {f,assembly,send,create,command}=await setup(),anchor=await send('频率验收锚点');let receipt=await create(anchor);
  for(let i=0;i<19;i++)receipt=await assembly.sessions.execute(anchor.access,command('rename',{sessionId:receipt.sessionId,expectedRevision:receipt.revision,title:'第 '+i+' 次明确更名'}));
  await assert.rejects(assembly.sessions.execute(anchor.access,command('rename',{sessionId:receipt.sessionId,expectedRevision:receipt.revision,title:'超过上限'})),{code:'AGENT_SESSION_CONTROL_LIMIT'});
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_shared_session_events WHERE agent_user_id=$1',[f.agentId])).rows[0].n,20);
 });
 await t.test('shared automatic summaries are idempotent source projections; leaving removes contributions and invalidates in-flight context',async()=>{
  const {f,assembly,send,create,command}=await setup(),a=await send('甲锚点'),b=await send('乙锚点',f.origin(f.other)),room=await create(a,{invitees:[f.other]});
  await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId}));
  const original=[];for(let i=0;i<7;i++)original.push(await send('乙的共享声明 '+i,f.origin(f.other)));
  const current=await send('甲总结共同话题'),snapshot=await assembly.context.assemble(current.access);assert.equal(snapshot.conversationData.summary.sourceCount,1);assert.equal(snapshot.conversationData.recent.length,6);
  const count=async()=>(await db.query('SELECT count(*)::int n FROM agent_conversation_summaries WHERE agent_user_id=$1',[f.agentId])).rows[0].n;assert.equal(await count(),1);await assembly.context.assemble(current.access);await assembly.context.revalidate(current.access,snapshot);assert.equal(await count(),1);
  assert.equal(snapshot.conversationData.summary.items[0].source.recordId,original[0].id);assert.equal(snapshot.conversationData.summary.items[0].author,f.other);
  await assembly.sessions.execute(b.access,command('leave',{sessionId:room.sessionId,expectedRevision:2}));
  await assert.rejects(assembly.context.revalidate(current.access,snapshot),{code:'AGENT_SESSION_SOURCE_CHANGED'});
  const next=await send('甲的新话题消息'),nextView=await assembly.context.assemble(next.access);assert(!JSON.stringify(nextView.conversationData).includes('乙的共享声明'));
  const bPrivate=await send('乙退出后的私人消息',f.origin(f.other)),privateView=await assembly.context.assemble(bPrivate.access);assert(!JSON.stringify(privateView.compatibility.history).includes('乙的共享声明'));assert(!JSON.stringify(privateView.conversationData).includes('乙的共享声明'));assert(!JSON.stringify(await repo.history(bPrivate.row)).includes('乙的共享声明'));
  assert.equal((await repo.get(original[0].id)).input_json.message,'乙的共享声明 0');
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[f.agentId])).rows[0].n,0);
 });
 await t.test('leaving and suppression invalidate replies derived transitively from the withdrawn shared source',async()=>{
  for(const operation of ['leave','forget']){
  const x=await setup({providerGateway:{invoke:async()=>({output:{accepted:true,completion:{reply:'派生复述：星桥7391'}}})}}),{f,assembly,send,create,command}=x;
  const fillers=Array.from({length:4},()=>randomUUID());for(const user of fillers)await db.query("INSERT INTO users(id,display_name,role)VALUES($1,'Lineage fixture participant','user')",[user]);
  const a=await send('甲锚点'),b=await send('乙锚点',f.origin(f.other)),room=await create(a,{invitees:[f.other,...fillers]});let revision=(await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId}))).revision;
  for(const user of fillers){const anchor=await send('明确参与锚点',f.origin(user));revision=(await assembly.sessions.execute(anchor.access,command('join',{sessionId:room.sessionId,expectedRevision:revision}))).revision;}
  const source=await send('乙的共享暗号星桥7391',f.origin(f.other)),derived=await send('甲询问乙暗号',f.origin(),{model:true}),transitive=await send('甲继续复述已知暗号',f.origin(),{model:true});
  for(let i=0;i<28;i++)await send('独立新消息 '+i,f.origin(fillers[i%fillers.length]));
  const before=await send('甲核对当前来源'),view=await assembly.context.assemble(before.access);assert(JSON.stringify(view.conversationData).includes('星桥7391'));
  const shown=[...view.conversationData.summary.items,...view.conversationData.recent].map(i=>i.interactionId);assert(!shown.includes(source.id));assert(shown.includes(derived.id));assert(shown.includes(transitive.id));
  if(operation==='leave')await assembly.sessions.execute(b.access,command('leave',{sessionId:room.sessionId,expectedRevision:revision}));
  else{const control=await send('记忆 帮助',f.origin(f.other),{control:true});await assembly.memory.execute(control.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',reference:{kind:'conversation',interactionId:source.id,part:'request'},expectedRevision:0});}
  const current=await send('乙退出后的甲新消息'),after=await assembly.context.assemble(current.access),ids=[...after.conversationData.summary.items,...after.conversationData.recent].map(i=>i.interactionId);
  assert(!ids.includes(source.id));assert(!ids.includes(derived.id),'first derived reply must not survive source exit');assert(!ids.includes(transitive.id),'transitive echo must not survive source exit');assert(!JSON.stringify(after.conversationData).includes('星桥7391'));
  assert.equal((await repo.get(derived.id)).result_json.reply,'派生复述：星桥7391');assert.equal((await repo.get(source.id)).input_json.message,'乙的共享暗号星桥7391');
  }
 });
 await t.test('concurrent replies completing after ingress do not rewrite an existing shared context snapshot',async()=>{
  const {f,assembly,send,create,command}=await setup(),a=await send('甲锚点'),b=await send('乙锚点',f.origin(f.other)),room=await create(a,{invitees:[f.other]});await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId}));
  const submit=async(origin,message)=>{const r=await assembly.channelService.webReceive({userId:origin.actorRef},{schemaVersion:'agent-web-message-v2',requestId:origin.eventRef,conversationId:origin.conversationRef,message,replyTo:null});return{id:r.id,origin,access:{origin,interactionId:r.id}};};
  const first=await submit(f.origin(),'稍后才完成的甲消息'),second=await submit(f.origin(f.other),'乙当前消息'),snapshot=await assembly.context.assemble(second.access);assert.equal(snapshot.conversationData.sourceCount,0);
  const prior=await repo.claim(f.agentId,'message');assert.equal(prior.id,first.id);await repo.settle(prior,{result:{reply:'乙消息进入以后才生成'}});
  assert.equal((await assembly.context.revalidate(second.access,snapshot)).conversationData.sourceCount,0);
  const next=await repo.claim(f.agentId,'message');assert.equal(next.id,second.id);await repo.settle(next,{result:{reply:'保持原快照'}});
 });
 await t.test('private summaries follow existing source suppression and natural expiry without changing originals',async()=>{
  const {f,assembly,send,advance}=await setup(),original=[];for(let i=0;i<7;i++)original.push(await send('私有原文 '+i));
  const anchor=await send('当前问题'),view=await assembly.context.assemble(anchor.access);assert.equal(view.conversationData.sourceCount,7);assert.equal(view.conversationData.summary.sourceCount,1);
  await assembly.memory.execute(anchor.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',reference:{kind:'conversation',interactionId:original[6].id,part:'request'},expectedRevision:0});
  await assert.rejects(assembly.context.revalidate(anchor.access,view));const after=await assembly.context.assemble(anchor.access);assert(!JSON.stringify(after.conversationData).includes('私有原文 6'));
  const scopeKey=view.conversationData.scopeKey;await db.query("INSERT INTO agent_conversation_summaries(agent_user_id,scope_key,fingerprint,algorithm,body_json,created_at,expires_at)SELECT $1,$2,repeat(md5(n::text),2),'source-excerpts-v1','{}',now(),now()+interval '1 hour'FROM generate_series(1,127)n ON CONFLICT DO NOTHING",[f.agentId,scopeKey]);
  const next=await send('缓存达到上限后的新问题');await assembly.context.assemble(next.access);assert.equal((await db.query('SELECT count(*)::int n FROM agent_conversation_summaries WHERE agent_user_id=$1 AND scope_key=$2',[f.agentId,scopeKey])).rows[0].n,128);
  await assert.rejects(db.query("UPDATE agent_conversation_summaries SET body_json='{}' WHERE agent_user_id=$1",[f.agentId]));
  advance(601000);await assert.rejects(assembly.context.revalidate(anchor.access,after));assert.equal((await assembly.context.assemble(anchor.access)).conversationData.sourceCount,0);
  assert.equal((await repo.get(original[6].id)).input_json.message,'私有原文 6');
 });
 await t.test('QQ shared membership never crosses group/bot, bypasses whitelist or disables the original real-mention contract',async()=>{
  const {f,assembly,send,create,command,disable,revokeSecond}=await setup({qq:true}),a=await send('甲锚点'),b=await send('乙锚点',f.qq('52399347')),room=await create(a);
  await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId}));const shared=await send('乙的群共享消息',f.qq('52399347')),current=await send('甲读取共享话题'),view=await assembly.context.assemble(current.access);assert(JSON.stringify(view.conversationData).includes('乙的群共享消息'));
  await assert.rejects(assembly.sessions.list({origin:{...current.origin,groupId:'905757032',conversationRef:'3922489710:905757032:495469022'},interactionId:current.id}),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
  const bad={...current.input,requestId:randomUUID(),source:{...current.input.source,mentions:['52399347']}};await assert.rejects(assembly.channelService.qqReceive(current.origin,bad),{code:'AGENT_CHANNEL_SOURCE_INVALID'});
  revokeSecond();assert.equal((await assembly.sessions.list(a.access)).items.length,1);await assert.rejects(assembly.context.revalidate(current.access,view),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
  disable();await assert.rejects(assembly.context.revalidate(current.access,view),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});assert.equal((await repo.get(shared.id)).input_json.message,'乙的群共享消息');
 });
 await t.test('shared topic management HTTP derives actors from auth; control replies need durable proof and no provider',async()=>{
  const {f,assembly,send}=await setup(),a=await send('网页管理锚点'),fastify=createRequire('/app/apps/api/package.json')('fastify')(),actor={userId:f.user,profile:{role:'user'}};t.after(()=>fastify.close());
  assembly.registerCompatibilityRoutes(fastify,{requireAuth:async req=>{req.actor=actor;},channelSecret:'bb'.repeat(32)});
  const url='/v1/me/agent/sessions?interactionId='+a.id,create=await fastify.inject({method:'POST',url:'/v1/me/agent/sessions/commands?interactionId='+a.id,payload:{schemaVersion:'agent-session-command-v1',requestId:randomUUID(),operation:'create',expectedRevision:0,title:'网页话题'}});assert.equal(create.statusCode,200,create.body);
  const list=await fastify.inject(url);assert.equal(list.statusCode,200,list.body);assert.equal(list.headers['cache-control'],'no-store');
  const foreign=await send('另一个人的锚点',f.origin(f.other));assert.equal((await fastify.inject('/v1/me/agent/sessions?interactionId='+foreign.id)).statusCode,404);
  assert.equal((await fastify.inject(url+'&actorRef='+f.other)).statusCode,400);
  const control=await send('会话 列表',f.origin(),{control:true});assert(control.result.sessionControl);await assembly.sessionControl.validate(control.row,control.result);
  await assert.rejects(assembly.sessionControl.validate(control.row,{...control.result,reply:'伪造操作成功'}),{code:'AGENT_SESSION_SOURCE_CHANGED'});
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_runs WHERE agent_user_id=$1',[f.agentId])).rows[0].n,0);
  const disabled=await configure(f);await assert.rejects(disabled.assembly.conversation(control.row),{code:'AGENT_SESSION_EXECUTOR_REQUIRED'});
 });
 await t.test('session expiry, source recall controls and atomic acceptance reject stale binding instead of sharing retroactive history',async()=>{
  const {f,assembly,send,create,command,advance}=await setup(),a=await send('甲锚点'),room=await create(a,{lifetimeSeconds:60}),old=await send('本人共享来源'),control=await send('记忆 帮助',f.origin(),{control:true});
  await assembly.memory.execute(control.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',reference:{kind:'conversation',interactionId:old.id,part:'request'},expectedRevision:0});
  const current=await send('来源已撤回的新问题'),view=await assembly.context.assemble(current.access);assert(!JSON.stringify(view.conversationData).includes('本人共享来源'));
  const origin=f.origin(),input={requestId:origin.eventRef,message:'不能在并发关闭后绑定',context:null,messageV2:{schemaVersion:'agent-message-source-v2',replyTo:null,...await assembly.sessions.prepareMessage(origin,{message:'不能在并发关闭后绑定'})}};
  await assembly.sessions.execute(a.access,command('close',{sessionId:room.sessionId}));
  await assert.rejects(repo.accept({agentId:f.agentId,origin,input,onAccepted:assembly.sessions.bindAccepted}),{code:'AGENT_SESSION_SOURCE_CHANGED'});
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_interactions WHERE agent_user_id=$1 AND event_ref=$2',[f.agentId,origin.eventRef])).rows[0].n,0);
  await assert.rejects(assembly.context.revalidate(current.access,view),{code:'AGENT_SESSION_SOURCE_CHANGED'});
  const newer=await create(a,{title:'到期话题',lifetimeSeconds:60}),expiry=await send('即将到期');advance(61000);assert.equal((await assembly.sessions.list(a.access)).items.find(i=>i.sessionId===newer.sessionId).state,'expired');await assert.rejects(assembly.context.assemble(expiry.access),{code:'AGENT_SESSION_SOURCE_CHANGED'});
 });
 await t.test('dense QQ shared validation retains the original policy-read limit without caching revocations across phases',async()=>{
  const x=await setup({qq:true,policyReadLimit:600,providerGateway:{invoke:async()=>({output:{accepted:true,completion:{reply:'收到'}}})}}),{f,assembly,send,create,command}=x;
  const a=await send('甲锚点'),b=await send('乙锚点',f.qq('52399347')),room=await create(a);await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId}));
  for(let i=0;i<6;i++)await send('真实链路结构的合成共享消息 '+i,f.qq(i%2?'52399347':'495469022'),{model:true});
  assert(x.policyReads()<=180,'one bounded phase must not repeatedly fetch identical channel policy');
  console.log(JSON.stringify({result:'AGENT_SHARED_POLICY_READ_BOUNDED',messages:6,policyReads:x.policyReads(),originalPolicyReadLimitPerMinute:600,ttlCache:false}));
  await assert.rejects(f.interaction.withAuthorizationSnapshot(async()=>{await f.interaction.authorize(f.qq());x.revokeSecond();}),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});
  const limited=await setup({qq:true,policyReadLimit:0});await assert.rejects(limited.f.interaction.authorize(limited.f.qq()),{code:'AGENT_INTERACTION_QQ_POLICY_RATE_LIMITED'});
  const current=await send('甲的新问题');await assert.rejects(assembly.context.assemble(current.access),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
 });
 await t.test('shared native own-reply quotes stay data-only and cannot resurrect a withdrawn ancestor',async()=>{
  const x=await setup({qq:true,providerGateway:{invoke:async()=>({output:{accepted:true,completion:{reply:'原文8137'}}})}}),{f,assembly,send,create,command}=x;
  const a=await send('甲锚点'),b=await send('乙锚点',f.qq('52399347')),room=await create(a);await assembly.sessions.execute(b.access,command('join',{sessionId:room.sessionId}));
  await send('乙的共享来源',f.qq('52399347'));const derived=await send('甲请复述',f.qq(),{model:true}),quoted=await send('只返回被引用的数字',f.qq(),{quote:derived});
  const view=await assembly.context.assemble(quoted.access);assert.equal(view.quote.state,'resolved');assert.equal(view.quote.content.text,'原文8137');assert.deepEqual(view.compatibility.history,[]);
  await assembly.sessions.execute(b.access,command('leave',{sessionId:room.sessionId,expectedRevision:2}));
  const after=await send('退出后不能引用派生旧回复',f.qq(),{quote:derived});await assert.rejects(assembly.context.assemble(after.access),{code:'AGENT_SESSION_QUOTE_UNAVAILABLE'});
 });
 await t.test('formal authenticated API and executor share common conversation controls and the original provider ledger',async()=>{
  const f=await fixture(),{createRuntime}=await load('runtime.mjs'),{createAgentInteractionRuntime}=await load('agent-interaction-runtime.mjs');
  const env={NODE_ENV:'test',DATABASE_URL:process.env.QA_LEDGER_TEST_URL,OTP_HMAC_KEY:'fixture-only'.repeat(4),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:f.agentId,AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_SECRET_ENCRYPTION_KEY:'de'.repeat(32),AGENT_PLUGINS_DISABLED:'mooyu.github',AGENT_SHARED_SESSIONS_ENABLED:'true',AGENT_CONVERSATION_SUMMARY_ENABLED:'true'};
  const app=createRuntime({env,loadTrustedRules:false});let execution,calls=0,interrupt=null;const prompts=[];
  try{
   const tokens={};for(const user of[f.user,f.other]){const token=randomUUID()+randomUUID(),grant=randomUUID();tokens[user]=token;await db.query("INSERT INTO device_grants(id,user_id,device_label,client_kind,scopes,authenticated_at,expires_at)VALUES($1,$2,'Shared local fixture','browser',ARRAY['profile:read'],now(),now()+interval '1 hour')",[grant,user]);await db.query('INSERT INTO access_tokens(id,token_hash,grant_id,expires_at)VALUES($1,$2,$3,now()+interval \'1 hour\')',[randomUUID(),createHash('sha256').update(token).digest(),grant]);}
   const before=await invariant(f);
   await (await load('agent-interaction-bootstrap.mjs')).bootstrapAgentInteractions({repository:repo,runtimeRepository:runtime,agentId:f.agentId,pluginHost:app.agentInteractionBaseService.pluginHost,unified:true});
   const {PostgresAgentProviderGatewayRepository}=await load('agent-provider-gateway-repository.mjs'),governance=new PostgresAgentProviderGatewayRepository(db),modelId='fixture-shared-'+randomUUID().slice(0,8),vault=(await load('agent-secret-vault.mjs')).createAgentSecretVault({masterKey:env.AGENT_SECRET_ENCRYPTION_KEY});
   await governance.registerModel({provider:'deepseek',modelId,catalogVersion:1,status:'active',taskClasses:['structured-generation'],supportsJsonSchema:true,maxInputTokens:60000,maxOutputTokens:7000,inputPriceMicrousdPerMillion:2000000,outputPriceMicrousdPerMillion:4000000,config:{fixture:true}});
   await db.query("INSERT INTO agent_blog_automation_settings(agent_user_id,enabled,model,topic_scope,updated_by_user_id)VALUES($1,false,$2,'Shared isolated acceptance',$3)",[f.agentId,modelId,f.owner]);
   const secret=vault.encrypt(f.agentId,'deepseek','synthetic-adapter-no-external-key');await db.query("INSERT INTO agent_provider_secrets(agent_user_id,provider,ciphertext,nonce,auth_tag,key_fingerprint,key_last_four,updated_by_user_id)VALUES($1,'deepseek',$2,$3,$4,$5,$6,$7)",[f.agentId,secret.ciphertext,secret.nonce,secret.authTag,secret.fingerprint,secret.lastFour,f.owner]);
   const controlsBefore=await invariant(f);
   execution=createAgentInteractionRuntime({env,pool:app.database.pool,service:app.agentInteractionBaseService,practiceService:app.practiceService,platformTools:app.agentPlatformBaseTools,adapter:async({request})=>{calls++;prompts.push(request.messages);if(interrupt)await interrupt();return{providerRequestId:'shared-'+randomUUID(),output:JSON.stringify({reply:'共享话题的合成回答'}),usage:{inputTokens:30,outputTokens:10},responseRef:{finishReason:'stop'}};}});
   const headers=user=>({authorization:'Bearer '+tokens[user]}),conversationId=randomUUID();
   const send=async(user,message)=>{const response=await app.app.inject({method:'POST',url:'/v1/me/assistant/messages',headers:headers(user),payload:{requestId:randomUUID(),conversationId,message}});assert.equal(response.statusCode,200,response.body);const id=response.json().data.interaction.id;assert((await execution.worker.tick('message')).completed);return id;};
   const anchorA=await send(f.user,'会话 创建：正式公共话题'),anchorB=await send(f.other,'记忆 帮助');assert.equal(calls,0);
   const privateId=await send(f.other,'乙的私人背景，不在共享话题中');assert.equal(calls,1);
   const list=await app.app.inject({url:'/v1/me/agent/sessions?interactionId='+anchorA,headers:headers(f.user)});assert.equal(list.statusCode,200,list.body);const room=list.json().data.items[0];
   const invite=await app.app.inject({method:'POST',url:'/v1/me/agent/sessions/commands?interactionId='+anchorA,headers:headers(f.user),payload:{schemaVersion:'agent-session-command-v1',requestId:randomUUID(),operation:'invite',sessionId:room.sessionId,expectedRevision:room.revision,invitees:[f.other]}});assert.equal(invite.statusCode,200,invite.body);
   const join=await app.app.inject({method:'POST',url:'/v1/me/agent/sessions/commands?interactionId='+anchorB,headers:headers(f.other),payload:{schemaVersion:'agent-session-command-v1',requestId:randomUUID(),operation:'join',sessionId:room.sessionId,expectedRevision:invite.json().data.revision}});assert.equal(join.statusCode,200,join.body);
   const b=await send(f.other,'乙在共享话题提出的问题'),a=await send(f.user,'甲请讨论共同的问题');assert.equal(calls,3);
   const data=prompts.at(-1).find(m=>m.content.includes('agent-conversation-data-v1'));assert.equal(data.role,'user');assert(data.content.includes('乙在共享话题提出的问题'));assert(!prompts.at(-1).some(m=>m.role==='system'&&m.content.includes('乙在共享话题提出的问题')));
   const receipt=await app.app.inject({url:'/v1/me/agent/interactions/'+a,headers:headers(f.user)});assert.equal(receipt.statusCode,200,receipt.body);assert.equal(receipt.json().data.reply,'共享话题的合成回答');
   assert.equal((await app.app.inject('/v1/me/agent/sessions?interactionId='+a)).statusCode,401);
   assert.equal((await app.app.inject({url:'/v1/me/agent/sessions?interactionId='+a,headers:headers(f.other)})).statusCode,404);
   assert.equal((await db.query('SELECT count(*)::int n FROM agent_provider_calls c JOIN agent_run_actions a ON a.id=c.action_id JOIN agent_runs r ON r.id=a.run_id WHERE r.agent_user_id=$1',[f.agentId])).rows[0].n,3);
   assert.deepEqual(await invariant(f),controlsBefore);assert.deepEqual((await invariant(f)).grants,before.grants);
   const capability=await app.agentInteractionService.capabilities();assert.equal(capability.sharedSessions,true);assert.equal(capability.conversationSummaries,true);
   const parent=await repo.get(a),child=await repo.attachTask(parent,{kind:'github-question',topic:'共享来源绑定验收',repositoryUrl:'https://github.com/owner/project'}),guard=app.agentUnifiedArchitecture.sharedTaskContext;
   const authority=await guard.validate(child);assert.equal(authority.parentInteractionId,a);assert.equal(authority.sessionId,room.sessionId);
   const {guardConversationTaskCore}=await load('agent-conversation-task-context.mjs');let dispatched=0;
   const core=guardConversationTaskCore({toolGateway:{invoke:async()=>{dispatched++;return{status:'succeeded'};}},providerGateway:{invoke:async()=>{dispatched++;return{status:'succeeded'};}},policyService:{decide:async()=>({decision:'allow'})}},()=>guard.validate(child));
   await core.toolGateway.invoke({});assert.equal(dispatched,1);assert.equal((await core.policyService.decide({})).conversationContextAuthority.parentInteractionId,a);
   const privateParent=await repo.get(privateId),privateChild=await repo.attachTask(privateParent,{kind:'github-question',topic:'私有摘要派生来源验收',repositoryUrl:'https://github.com/owner/project'});assert.equal((await guard.validate(privateChild)).scope,'private-conversation');
   const forget=await app.app.inject({method:'POST',url:'/v1/me/agent/memory/commands?scope=conversation&interactionId='+b,headers:headers(f.other),payload:{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',reference:{kind:'conversation',interactionId:anchorB,part:'request'},expectedRevision:0}});assert.equal(forget.statusCode,200,forget.body);await assert.rejects(guard.validate(privateChild));
   const bRow=await repo.get(b);interrupt=()=>app.agentUnifiedArchitecture.sessions.execute({origin:bRow.origin_json,interactionId:b},{schemaVersion:'agent-session-command-v1',requestId:randomUUID(),operation:'leave',sessionId:room.sessionId,expectedRevision:join.json().data.revision});
   const pending=await app.app.inject({method:'POST',url:'/v1/me/assistant/messages',headers:headers(f.user),payload:{requestId:randomUUID(),conversationId,message:'生成期间退出验收'}});assert.equal(pending.statusCode,200,pending.body);
   const outcome=await execution.worker.tick('message');assert.equal(outcome.completed,false);assert.equal(outcome.code,'AGENT_SESSION_SOURCE_CHANGED');
   assert.equal((await repo.get(pending.json().data.interaction.id)).checkpoint_json,null);assert.equal(calls,4);
   await assert.rejects(guard.validate(child),{code:'AGENT_SESSION_SOURCE_CHANGED'});await assert.rejects(core.providerGateway.invoke({}),{code:'AGENT_SESSION_SOURCE_CHANGED'});assert.equal(dispatched,1);
   await assert.rejects(app.agentInteractionService.status(parent.origin_json,child.id),{code:'AGENT_SESSION_SOURCE_CHANGED'});assert.equal((await repo.get(child.id)).state,'queued');

  }finally{await execution?.close();await app.app.close();}
 });
 console.log(JSON.stringify({result:'AGENT_SHARED_CONVERSATION_LOCAL_ACCEPTED',explicitParticipation:true,privateHistoryShared:false,summaryAlgorithm:'source-excerpts-v1',automaticProviderCalls:0,grantsChanged:false,oldTasksRetried:false,existingServicesChanged:false,paperEnabled:false}));
};
