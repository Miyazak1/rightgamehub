const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{createRequire}=require('node:module');
module.exports=async({t,fixture,db,repo,runtime,load,configure})=>{
 const {createAgentInteractionService}=await load('agent-interaction-service.mjs'),{createAgentPluginHost}=await load('agent-plugin-host.mjs'),{banterAgentPlugin}=await load('agent-plugins/banter/index.mjs'),{stableHash}=await load('researcher-qa-protocol/stable-json.mjs');
 async function setup(providerGateway={invoke:async()=>({output:{accepted:true,completion:{reply:'你这气势，像开机动画，热闹得很。'}}})}){
  const f=await fixture();let enabled=true,second=true,offset=0;
  const host=createAgentPluginHost({definitions:[banterAgentPlugin],activePlugins:[{id:'mooyu.banter',version:'1.0.0'}]});
  f.interaction=createAgentInteractionService({repository:repo,agentId:f.agentId,pluginHost:host,readQQPolicy:async()=>({agentId:f.agentId,botId:'3922489710',groupId:'905757031',allowedUsers:second?['495469022','52399347']:['495469022'],enabled})});
  const {assembly,ports}=await configure(f,providerGateway,true,{sharedSessionsEnabled:true,summariesEnabled:true,banterEnabled:true,clock:()=>new Date(Date.now()+offset)});
  const input=(text,o,{natural=false,proof=null,quote=null}={})=>({schemaVersion:'agent-channel-message-v2',requestId:randomUUID(),message:text,replyTo:quote?{agentId:f.agentId,channel:'qq',actorRef:quote.origin.actorRef,conversationRef:quote.origin.conversationRef,reference:{kind:'conversation',interactionId:quote.id,part:'reply'}}:null,referenceResolution:quote?{state:'resolved',reason:quote.origin.actorRef===o.actorRef?'native-source-mapped':'shared-native-candidate',nativeMessageId:'999999',sourceValueSha256:stableHash(quote.result.reply)}:null,source:{schemaVersion:natural?'qq-message-source-v3':'qq-message-source-v2',botId:o.botId,groupId:o.groupId,userId:o.actorRef,messageId:o.eventRef,mentions:natural?[]:[o.botId],replyMessageId:quote?'999999':null,...(natural?{modeBinding:proof.modeBinding}:{})}});
  const probe=(text,o)=>assembly.channelService.modeProbe(o,{schemaVersion:'agent-banter-probe-v1',message:text,source:{schemaVersion:'qq-message-probe-v1',botId:o.botId,groupId:o.groupId,userId:o.actorRef,messageId:o.eventRef,mentions:[],replyMessageId:null}});
  async function send(text,actor='495469022',{natural=false,model=false,quote=null,finish=true}={}){
   const origin=f.qq(actor),proof=natural?await probe(text,origin):null;if(natural)assert(proof.allowed);
   const submitted=input(text,origin,{natural,proof,quote}),receipt=await assembly.channelService.qqReceive(origin,submitted);let row=await repo.get(receipt.id),result;
   if(finish){const leased=await repo.claim(f.agentId,'message');assert.equal(leased.id,row.id);result=model||row.input_json.messageV2.banterControl?await assembly.conversation(leased):{reply:'合成普通回答'};await repo.settle(leased,{result});row=await repo.get(row.id);}
   return{id:row.id,origin,input:submitted,row,result,access:{origin,interactionId:row.id}};
  }
  return{f,host,assembly,ports,input,probe,send,advance:ms=>offset+=ms,disable:()=>enabled=false,revokeSecond:()=>second=false};
 }
 const retained=async f=>(await db.query("SELECT json_build_object('grants',(SELECT json_agg(g ORDER BY id) FROM agent_capability_grants g WHERE agent_user_id=$1),'schedules',(SELECT json_agg(s ORDER BY id) FROM agent_schedules s WHERE agent_user_id=$1),'participants',(SELECT json_agg(p ORDER BY channel,actor_ref) FROM agent_channel_participants p WHERE agent_user_id=$1),'settings',(SELECT json_agg(b) FROM agent_blog_automation_settings b WHERE agent_user_id=$1)) value",[f.agentId])).rows[0].value;
 await t.test('D5 controls reuse shared sessions, retain existing permissions and replay one immutable receipt without provider work',async()=>{
  const x=await setup(),before=await retained(x.f),start=await x.send('开启斗嘴');assert.equal(start.result.modeControl.operation,'create');
  const again=await x.assembly.modes.execute(start.row);assert.deepEqual(again,start.result);
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_session_modes WHERE agent_user_id=$1',[x.f.agentId])).rows[0].n,1);
  const mode=await x.assembly.modes.current(start.origin);assert.equal(mode.owner_ref,start.origin.actorRef);assert.equal(mode.participation,'joined');
  await x.send('我也来','52399347');assert.equal((await x.probe('轮到我了',x.f.qq('52399347'))).allowed,true);
  await x.send('停嘴','52399347',{natural:true});assert.equal((await x.probe('再来',x.f.qq('52399347'))).allowed,false);assert.equal((await x.probe('继续',x.f.qq())).allowed,true);
  await x.send('不玩了','495469022',{natural:true});assert.equal((await x.probe('继续',x.f.qq())).allowed,false);assert.deepEqual(before,await retained(x.f));
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_runs WHERE agent_user_id=$1',[x.f.agentId])).rows[0].n,0);
  await assert.rejects(db.query('DELETE FROM agent_session_mode_controls WHERE agent_user_id=$1',[x.f.agentId]));
 });
 await t.test('D5 natural messages preserve native no-mention evidence, quote provenance, governed workflow and bounded no-tool generation',async()=>{
  const calls=[],x=await setup({invoke:async request=>{calls.push(request);return{output:{accepted:true,completion:{reply:'山雀6284'}}};}});
  await x.send('开启斗嘴');await x.send('我也来','52399347');const source=await x.send('气势够不够','495469022',{natural:true,model:true});
  assert.equal(source.row.input_json.messageV2.channelSource.mentions.length,0);assert.equal(source.row.input_json.messageV2.channelSource.schemaVersion,'qq-message-source-v3');
  assert.equal(calls.length,1);assert.equal(calls[0].modelPolicy.maxOutputTokens,256);assert(calls[0].tokenCeiling<=256);
  assert(calls[0].request.messages[0].content.includes('轻松斗嘴游戏'));assert(!calls[0].request.messages[0].content.includes('工具定义：'));
  const run=(await db.query('SELECT workflow_version,budget_json FROM agent_runs WHERE id=$1',[source.row.run_id])).rows[0];assert.equal(run.workflow_version,5);
  const q=await x.send('只返回引用的数字','52399347',{natural:true,quote:source});const context=await x.assembly.context.assemble(q.access);
  assert.equal(context.quote.state,'resolved');assert.equal(context.quote.content.text,source.result.reply);assert.deepEqual(context.preferenceData.items,[]);assert.equal(context.presentationStyle.plugin.id,'mooyu.banter');
  await assert.rejects(x.assembly.tools.invoke({binding:{kind:'interaction',interactionId:q.id},requestId:randomUUID(),name:'get_agent_work',args:{view:'tasks'}}),{code:'AGENT_UNIFIED_TOOL_SCOPE_DENIED'});
  const duplicate=await x.assembly.channelService.qqReceive(source.origin,source.input);assert.equal(duplicate.id,source.id);assert.equal(calls.length,1);
 });
 await t.test('D5 stop is applied at ingress while generation is blocked, and prevents the old response from checkpointing or delivery',async()=>{
  let enter,release;const entered=new Promise(r=>enter=r),blocked=new Promise(r=>release=r),x=await setup({invoke:async()=>{enter();await blocked;return{output:{accepted:true,completion:{reply:'这条应被停止拦截'}}};}});
  await x.send('开启斗嘴');const turn=await x.send('接着聊','495469022',{natural:true,finish:false}),leased=await repo.claim(x.f.agentId,'message');assert.equal(leased.id,turn.id);
  const generating=x.assembly.conversation(leased);generating.catch(()=>{});await entered;
  const stop=await x.send('停嘴','495469022',{natural:true,finish:false});assert.equal((await x.probe('还接话吗',x.f.qq())).allowed,false);
  release();await assert.rejects(generating);assert.equal((await repo.get(turn.id)).checkpoint_json,null);assert.equal((await repo.get(stop.id)).state,'queued');
  await repo.settle(leased,{errorCode:'AGENT_MODE_SOURCE_CHANGED'});
  const stopLease=await repo.claim(x.f.agentId,'message'),result=await x.assembly.conversation(stopLease);await repo.settle(stopLease,{result});assert.equal(result.modeControl.operation,'close');
 });
 await t.test('D5 idle, expiry, plugin disable and whitelist revocation fail closed without overriding ordinary requests',async()=>{
  const x=await setup();await x.send('开启斗嘴');assert.equal((await x.probe('查询任务',x.f.qq())).allowed,false);
  await x.send('我也来','52399347');x.revokeSecond();await assert.rejects(x.probe('继续',x.f.qq('52399347')),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
  x.advance(91000);assert.equal((await x.probe('继续',x.f.qq())).allowed,false);assert.equal((await x.probe('停嘴',x.f.qq())).allowed,true);
  x.advance(600000);assert.equal((await x.probe('继续',x.f.qq())).allowed,false);x.host.setEnabled('mooyu.banter',false);await assert.rejects(x.probe('继续',x.f.qq()),{code:'AGENT_MODE_DISABLED'});
 });
 await t.test('D5 read-only natural admission requires the existing signed channel identity and exact scope',async()=>{
  const x=await setup();await x.send('开启斗嘴');const app=createRequire('/app/apps/api/package.json')('fastify')();t.after(()=>app.close());
  const {registerAgentChannelMessageRoutes}=await load('agent-channel-message-routes.mjs'),{agentContextChannelSignature,AGENT_CHANNEL_CONTEXT_PATH}=await load('agent-channel-context-protocol.mjs');const secret='bc'.repeat(32);
  registerAgentChannelMessageRoutes(app,{service:x.assembly.channelService,requireAuth:async()=>{},channelSecret:secret});
  const origin=x.f.qq(),body={agentId:x.f.agentId,operation:'mode-probe',origin,input:{schemaVersion:'agent-banter-probe-v1',message:'继续接招',source:{schemaVersion:'qq-message-probe-v1',botId:origin.botId,groupId:origin.groupId,userId:origin.actorRef,messageId:origin.eventRef,mentions:[],replyMessageId:null}}};
  assert.equal((await app.inject({method:'POST',url:AGENT_CHANNEL_CONTEXT_PATH,payload:body})).statusCode,401);
  const post=async b=>{const at=String(Date.now()),id=randomUUID();return app.inject({method:'POST',url:AGENT_CHANNEL_CONTEXT_PATH,headers:{'x-agent-channel-time':at,'x-agent-channel-request':id,'x-agent-channel-signature':agentContextChannelSignature(secret,at,id,b)},payload:b});};
  const before=(await db.query('SELECT count(*)::int n FROM agent_interactions WHERE agent_user_id=$1',[x.f.agentId])).rows[0].n;
  const allowed=await post(body);assert.equal(allowed.statusCode,200);assert.equal(allowed.json().data.allowed,true);
  const foreign=structuredClone(body);foreign.origin.actorRef='100000009';foreign.origin.conversationRef=[origin.botId,origin.groupId,foreign.origin.actorRef].join(':');foreign.input.source.userId=foreign.origin.actorRef;assert.equal((await post(foreign)).statusCode,403);
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_interactions WHERE agent_user_id=$1',[x.f.agentId])).rows[0].n,before);
 });
 await t.test('D5 natural admission never falls back to ordinary chat if idle expiry or topic replacement races with its probe',async()=>{
  const x=await setup();await x.send('开启斗嘴');const origin=x.f.qq(),proof=await x.probe('继续接招',origin),submitted=x.input('继续接招',origin,{natural:true,proof});
  const prepare=async()=>x.assembly.modes.prepare(origin,{message:submitted.message,messageV2:{channelSource:submitted.source,...await x.assembly.sessions.prepareMessage(origin,{message:submitted.message})}});
  x.advance(91000);await assert.rejects(prepare(),{code:'AGENT_MODE_SOURCE_CHANGED'});
  await x.send('停嘴');await x.send('开启斗嘴');await assert.rejects(prepare(),{code:'AGENT_MODE_SOURCE_CHANGED'});
  const fresh=await x.probe('新一轮',x.f.qq());assert(fresh.allowed);assert.notEqual(fresh.modeBinding.sessionId,proof.modeBinding.sessionId);
 });
 await t.test('D5 explicit reactivation renews only idle admission, preserves original expiry and counters, and replay cannot renew it again',async()=>{
  const x=await setup();const start=await x.send('开启斗嘴'),before=await x.assembly.modes.current(start.origin);x.advance(91000);assert.equal((await x.probe('继续',x.f.qq())).allowed,false);
  const resume=await x.send('开启斗嘴'),after=await x.assembly.modes.current(start.origin);assert.equal(resume.result.modeControl.operation,'already-joined');assert.equal(after.session_id,before.session_id);assert.equal(String(after.expires_at),String(before.expires_at));assert.equal(after.turn_count,before.turn_count);assert.equal(after.revision,before.revision);assert((await x.probe('继续',x.f.qq())).allowed);
  x.advance(91000);await x.assembly.modes.execute(resume.row);assert.equal((await x.probe('继续',x.f.qq())).allowed,false);
  await x.send('停嘴');await assert.rejects(x.assembly.modes.validateControl(resume.row,resume.result),{code:'AGENT_MODE_SOURCE_CHANGED'});
 });
 await t.test('D5 stop retains a bounded control path at chat rate limits and never reinterprets a retained old message as a mode command',async()=>{
  const x=await setup();await x.send('开启斗嘴');
  const old=await repo.accept({agentId:x.f.agentId,origin:x.f.qq(),input:{requestId:randomUUID(),message:'开启斗嘴',context:null}});assert.equal(await x.assembly.modes.execute(old),null);
  for(let i=0;i<8;i++)await repo.accept({agentId:x.f.agentId,origin:x.f.qq(),input:{requestId:randomUUID(),message:'新建限流验收消息 '+i,context:null}});
  const stop=await x.send('停嘴','495469022',{natural:true,finish:false});assert.equal((await x.probe('继续',x.f.qq())).allowed,false);
  assert.equal((await repo.get(old.id)).state,'queued');assert.equal((await repo.get(stop.id)).state,'queued');
  assert.equal((await db.query('SELECT count(*)::int n FROM agent_runs WHERE agent_user_id=$1',[x.f.agentId])).rows[0].n,0);
 });
 console.log(JSON.stringify({result:'AGENT_BANTER_DB_ACCEPTED',realProviderCalls:0,commonSessions:true,automaticGrants:false,stopDuringGeneration:true,oldTasksRetried:false,onlineTouched:false,paperEnabled:false}));
};
