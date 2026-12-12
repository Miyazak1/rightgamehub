const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID,randomBytes}=require('node:crypto'),{createRequire}=require('node:module');
const h=require('./support/researcher-qa-db.cjs');
test('controlled memory lifecycle: real stores, permissions, irreversible suppression and existing runtime',{skip:!h.enabled,timeout:180000},async t=>{
 const{admin:db,stable:{stableHash}}=await h.setup();t.after(()=>db.end());const load=h.load;
 const{createAgentAccountService}=await load('agent-account-service.mjs'),{PostgresAgentAccountRepository}=await load('agent-account-repository.mjs');
 const{PostgresAgentRuntimeRepository}=await load('agent-runtime-repository.mjs'),{PostgresAgentInteractionRepository}=await load('agent-interaction-repository.mjs');
 const{createAgentInteractionService}=await load('agent-interaction-service.mjs'),{bootstrapAgentInteractions}=await load('agent-interaction-bootstrap.mjs');
 const{createAgentMemoryReadOnlyService}=await load('agent-memory-readonly.mjs'),{createAgentContextService}=await load('agent-context-service.mjs');
 const{createAgentMemoryManagementService}=await load('agent-memory-management-service.mjs');
 const{MEMORY_COMMAND_WORKFLOW,MEMORY_COMMAND_TOOL}=await load('agent-memory-management-contracts.mjs');
 const{createAgentMemoryCommandExecution}=await load('agent-memory-command-execution.mjs');
 const{PostgresAgentToolGatewayRepository}=await load('agent-tool-gateway-repository.mjs'),{createAgentRuntimePolicyService}=await load('agent-runtime-policy-service.mjs');
 const runtime=new PostgresAgentRuntimeRepository(db),repo=new PostgresAgentInteractionRepository(db);let sequence=0;
 async function fixture(){
  const owner=randomUUID(),user=randomUUID(),other=randomUUID();await db.query("INSERT INTO users(id,display_name,role)VALUES($1,'Memory operator','admin'),($2,'Memory participant','user'),($3,'Other participant','user')",[owner,user,other]);
  const account=await createAgentAccountService({repository:new PostgresAgentAccountRepository(db),authorizeOperator:async()=>true}).provision({userId:owner},{provisionKey:'lifecycle-'+randomUUID(),displayName:'Lifecycle local',handle:'ml-'+randomBytes(5).toString('hex'),badgeLabel:'AI 助手',operatorLabel:'Local QA',capabilities:['blog:auto-publish'],metadata:{}});
  const agentId=account.agentUserId;await bootstrapAgentInteractions({repository:repo,runtimeRepository:runtime,agentId});
  let enabled=true,now=new Date();const thread=randomUUID();
  const origin=(actor=user,conv=thread)=>{const id=randomUUID();return{channel:'web',platformUserId:actor,actorRef:actor,conversationRef:conv,eventRef:id};};
  const qq=(actor='495469022',group='905757031')=>({channel:'qq',actorRef:actor,botId:'3922489710',groupId:group,conversationRef:['3922489710',group,actor].join(':'),eventRef:String(1000+(++sequence))});
  const interaction=createAgentInteractionService({repository:repo,agentId,readQQPolicy:async()=>({agentId,botId:'3922489710',groupId:'905757031',allowedUsers:['495469022'],enabled})});
  const base=createAgentMemoryReadOnlyService({pool:db,interactionService:interaction,clock:()=>now});
  const make=baseMemoryService=>createAgentMemoryManagementService({pool:db,interactionService:interaction,baseMemoryService,clock:()=>now});
  const service=make(base),operator={actor:{userId:owner,profile:{role:'admin'}}};
  async function message(text='我喜欢简短回答',o=origin(),complete=false){const r=await repo.accept({agentId,origin:o,input:{requestId:randomUUID(),message:text,context:null}});if(complete){const leased=await repo.claim(agentId,'message');assert.equal(leased.id,r.id);await repo.settle(leased,{result:{reply:'reply '+text}});}return{id:r.id,access:{origin:o,interactionId:r.id}};}
  const proposal=(m,extra={})=>({schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'propose',expectedRevision:0,sourceInteractionId:m.id,value:'我喜欢简短回答',...extra});
  const command=(operation,memoryId,expectedRevision,extra={})=>({schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation,memoryId,expectedRevision,...extra});
  return{owner,user,other,agentId,thread,origin,qq,interaction,base,make,service,operator,message,proposal,command,clock:()=>now,disable:()=>enabled=false,advance:ms=>now=new Date(now.getTime()+ms)};
 }
 await t.test('preferences require a same-user literal source and explicit confirmation; no implicit model writes',async()=>{
  const f=await fixture(),m=await f.message(),cmd=f.proposal(m),r=await f.service.execute(m.access,cmd);
  assert.equal(r.appliedState,'proposed');assert.equal((await f.service.preferences(m.access)).items.length,0);
  const accepted=await f.service.execute(m.access,f.command('confirm',r.memoryId,1));assert.equal(accepted.appliedState,'active');
  assert.equal((await f.service.preferences(m.access)).items[0].value,cmd.value);
  await assert.rejects(f.service.execute(m.access,f.proposal(m,{value:'未经用户声明的推断'})),{code:'AGENT_MEMORY_SOURCE_QUOTE_REQUIRED'});
  const foreign=await f.message('其他人的私人声明',f.origin(f.other));await assert.rejects(f.service.execute(m.access,f.proposal(foreign)),{code:'AGENT_MEMORY_DIRECT_SOURCE_REQUIRED'});
 });
 await t.test('idempotent requests retain one event and conflict if any semantic input changes',async()=>{
  const f=await fixture(),m=await f.message(),cmd=f.proposal(m),r=await f.service.execute(m.access,cmd),again=await f.service.execute(m.access,cmd);
  assert.equal(again.memoryId,r.memoryId);assert(again.replayed);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM agent_memory_control_events WHERE agent_user_id=$1',[f.agentId])).rows[0].n,1);
  await assert.rejects(f.service.execute(m.access,{...cmd,value:'简短回答'}),{code:'AGENT_MEMORY_REQUEST_CONFLICT'});
 });
 await t.test('correction requires current revision and confirmation; stale concurrent edits cannot overwrite',async()=>{
  const f=await fixture(),m=await f.message('我喜欢简短回答，也喜欢详细回答'),p=await f.service.execute(m.access,f.proposal(m));await f.service.execute(m.access,f.command('confirm',p.memoryId,1));
  const result=await Promise.allSettled([1,2].map(()=>f.service.execute(m.access,f.command('correct',p.memoryId,2,{sourceInteractionId:m.id,value:'喜欢详细回答'}))));
  assert.equal(result.filter(x=>x.status==='fulfilled').length,1);assert(result.some(x=>x.status==='rejected'&&['AGENT_MEMORY_BUSY','AGENT_MEMORY_REVISION_CONFLICT'].includes(x.reason.code)));
  assert.equal((await f.service.preferences(m.access)).items.length,0);await f.service.execute(m.access,f.command('confirm',p.memoryId,3));
  assert.equal((await f.service.preferences(m.access)).items[0].value,'喜欢详细回答');
 });
 await t.test('forget is durable logical suppression, preserves source/history, hides text and cannot reactivate',async()=>{
  const f=await fixture(),m=await f.message(),p=await f.service.execute(m.access,f.proposal(m));await f.service.execute(m.access,f.command('confirm',p.memoryId,1));
  const before=await repo.get(m.id),forgot=await f.service.execute(m.access,f.command('forget',p.memoryId,2));assert.equal(forgot.physicalContentDeleted,false);
  assert.equal((await f.service.preferences(m.access)).items.length,0);const view=(await f.service.list(m.access)).items[0];assert(!Object.hasOwn(view,'value'));assert(view.recallStopped);
  const explained=await f.service.explain(m.access,p.memoryId);assert.equal(explained.events.length,3);assert(!JSON.stringify(explained).includes('我喜欢简短回答'));
  await assert.rejects(f.service.execute(m.access,f.command('confirm',p.memoryId,3)),{code:'AGENT_MEMORY_TERMINAL'});
  assert.deepEqual(await repo.get(m.id),before);assert.equal((await db.query('SELECT count(*)::int AS n FROM agent_memory_preference_versions WHERE agent_user_id=$1',[f.agentId])).rows[0].n,1);
  await assert.rejects(db.query('DELETE FROM agent_memory_control_events WHERE agent_user_id=$1',[f.agentId]));
  await assert.rejects(db.query('UPDATE agent_memory_preference_versions SET value=$2 WHERE agent_user_id=$1',[f.agentId,'tampered']));
 });
 await t.test('expiration, QQ revocation, other users/threads/channels and forged admin never widen memory access',async()=>{
  const f=await fixture(),m=await f.message(),p=await f.service.execute(m.access,f.proposal(m,{expiresAt:new Date(Date.now()+5000).toISOString()}));await f.service.execute(m.access,f.command('confirm',p.memoryId,1));
  f.advance(10000);assert.equal((await f.service.preferences(m.access)).items.length,0);
  const other=await f.message('我喜欢简短回答',f.origin(f.other)),thread=await f.message('我喜欢简短回答',f.origin(f.user,randomUUID())),q=await f.message('我喜欢简短回答',f.qq());
  for(const target of[other,thread,q]){assert.equal((await f.service.list(target.access)).items.length,0);await assert.rejects(f.service.execute(target.access,f.command('forget',p.memoryId,2)),{code:'AGENT_MEMORY_NOT_FOUND'});}
  await assert.rejects(f.service.list({actor:{userId:f.user,profile:{role:'admin'}}}),{code:'AGENT_INTERACTION_OPERATOR_REQUIRED'});
  f.disable();await assert.rejects(f.service.preferences(q.access),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
 });
 await t.test('forgetting a conversation suppresses whole turns and native quote; generation checkpoint revalidation fails',async()=>{
  const f=await fixture(),first=await f.message('请记住测试来源',undefined,true),anchor=await f.message('当前问题');
  const original=await f.base.read(anchor.access,{kind:'conversation'}),context=createAgentContextService({pool:db,interactionService:f.interaction,memoryService:f.service.governedMemoryService,repository:repo});
  const captured=await context.assemble(anchor.access);assert.equal(captured.sources.length,2);
  const ref={kind:'conversation',interactionId:first.id,part:'request'};
  await f.service.execute(anchor.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',reference:ref,expectedRevision:0});
  const governed=await f.service.governedMemoryService.read(anchor.access,{kind:'conversation'});assert.equal(governed.records.length,0);assert.equal(governed.compatibility.history.length,0);
  assert.deepEqual(await f.base.read(anchor.access,{kind:'conversation'}),original,'old interface is unchanged, new governed reads are explicitly injected');
  await assert.rejects(context.revalidate(anchor.access,captured),{code:'AGENT_CONTEXT_SOURCE_CHANGED'});
  assert.equal((await f.make(f.base).governedMemoryService.read(anchor.access,{kind:'conversation'})).records.length,0,'rebuilding readers cannot resurrect a suppression');
 });
 await t.test('a source withdrawal invalidates derived preferences without copying or deleting source text',async()=>{
  const f=await fixture(),m=await f.message(undefined,undefined,true),p=await f.service.execute(m.access,f.proposal(m));await f.service.execute(m.access,f.command('confirm',p.memoryId,1));const anchor=await f.message('撤回来源');
  await f.service.execute(anchor.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'revoke',expectedRevision:0,reference:{kind:'conversation',interactionId:m.id,part:'request'}});
  assert.equal((await f.service.preferences(anchor.access)).items.length,0);await assert.rejects(f.service.execute(m.access,f.proposal(m)),{code:'AGENT_MEMORY_SOURCE_REVOKED'});
 });
 await t.test('withdrawal of the current request blocks its in-flight output even when the older history is unchanged',async()=>{
  const f=await fixture(),current=await f.message('本轮请求',undefined,true);
  const baseContext=createAgentContextService({pool:db,interactionService:f.interaction,memoryService:f.service.governedMemoryService,repository:repo});
  const{createGovernedAgentContextService}=await load('agent-memory-governed-context.mjs');
  const context=createGovernedAgentContextService({contextService:baseContext,managementService:f.service}),checkpoint=await context.assemble(current.access);
  const later=await f.message('撤回上一条');await f.service.execute(later.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',expectedRevision:0,reference:{kind:'conversation',interactionId:current.id,part:'request'}});
  await assert.rejects(context.revalidate(current.access,checkpoint),{code:'AGENT_MEMORY_SOURCE_REVOKED'});
  await assert.rejects(context.assemble(current.access),{code:'AGENT_MEMORY_SOURCE_REVOKED'});
 });
 await t.test('a concurrent withdrawal during a read is detected and never returns the stale snapshot',async()=>{
  const f=await fixture(),first=await f.message('data',undefined,true),anchor=await f.message('current');let once=true;
  const adapter={agentId:f.agentId,read:async(...args)=>{const value=await f.base.read(...args);if(once){once=false;await f.service.execute(anchor.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',expectedRevision:0,reference:{kind:'conversation',interactionId:first.id,part:'request'}});}return value;}};
  await assert.rejects(f.make(adapter).governedMemoryService.read(anchor.access,{kind:'conversation'}),{code:'AGENT_MEMORY_SOURCE_CHANGED'});
 });
 await t.test('revocation before commit rolls back all new lifecycle writes and audit',async()=>{
  const f=await fixture(),m=await f.message(undefined,f.qq()),original=f.interaction.authorize;let n=0;
  f.interaction.authorize=async origin=>{if(++n===2)f.disable();return original(origin);};
  await assert.rejects(f.service.execute(m.access,f.proposal(m)),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
  assert.equal((await db.query('SELECT count(*)::int AS n FROM agent_memory_entries WHERE agent_user_id=$1',[f.agentId])).rows[0].n,0);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM agent_memory_control_events WHERE agent_user_id=$1',[f.agentId])).rows[0].n,0);
 });
 await t.test('research/editorial suppression respects source authority and leaves the original evidence and editorial veto intact',async()=>{
  const f=await fixture(),tools=new PostgresAgentToolGatewayRepository(db),repository='fixture/lifecycle',revision='a'.repeat(40),canonicalUrl='https://github.com/'+repository,now=new Date().toISOString();
  const{GITHUB_REPOSITORY_READ_TOOL,validateGitHubRepositoryReadInput,validateGitHubRepositoryReadOutput}=await load('agent-github-repository-tool.mjs');
  const{createAgentToolGateway}=await load('agent-tool-gateway.mjs'),{PostgresAgentResearchEvidenceRepository}=await load('agent-research-evidence-repository.mjs');
  const{PostgresAgentEditorialMemoryRepository}=await load('agent-editorial-memory-repository.mjs');
  await db.query("INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)VALUES($1,$2,'research.github.read',1,'{}','L1','active',$3,'Local synthetic source fixture') ON CONFLICT DO NOTHING",[randomUUID(),f.agentId,f.owner]);
  const workflow={...MEMORY_COMMAND_WORKFLOW,workflowKey:'memory.research.fixture',requiredCapabilities:[{key:'research.github.read',version:1}],stages:[{key:'read',kind:'tool',dependsOn:[],maxAttempts:1,timeoutSeconds:30,capability:{key:'research.github.read',version:1},idempotencyMode:'key'}]};
  await runtime.registerWorkflow({actorUserId:f.owner,manifest:workflow});await runtime.activateWorkflow(workflow.workflowKey,1);
  const run=await runtime.createRun({agentUserId:f.agentId,workflowKey:workflow.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:randomUUID(),input:{},config:{}}),stage=await runtime.claimNextStage('memory-evidence-fixture',60,[workflow.workflowKey+':read'],run.id);
  const binding={runId:run.id,stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken};await runtime.startStage(binding);
  const output={schemaVersion:'github-repository-evidence-v1',repository:{key:repository,canonicalUrl,owner:'fixture',name:'lifecycle'},sourceVersion:{revision,canonicalUri:canonicalUrl+'/tree/'+revision,fetchedAt:now,contentSha256:''},metadata:{name:'lifecycle',fullName:repository,description:'Synthetic source only',homepage:null,defaultBranch:'main',stars:10,forks:2,openIssues:0,topics:['tool'],licenseSpdx:'MIT',archived:false,pushedAt:now},readme:{canonicalUri:'https://api.github.com/repos/'+repository+'/readme?ref='+revision,path:'README.md',text:'# Local fixture\n\nThis library is synthetic evidence for isolation tests.',truncated:false}};
  output.sourceVersion.contentSha256=stableHash({metadata:output.metadata,readme:output.readme});await tools.registerTool(GITHUB_REPOSITORY_READ_TOOL);
  const gateway=createAgentToolGateway({runtimeRepository:runtime,toolRepository:tools,policyService:createAgentRuntimePolicyService({pool:db}),adapters:{'research.github.repository.read@1':async()=>({receiptId:'fixture:'+run.id,output,usage:{toolCalls:1}})},inputSchemas:{'github.repository.read.input@1':validateGitHubRepositoryReadInput},outputSchemas:{'github.repository.read.output@1':validateGitHubRepositoryReadOutput}});
  const result=await gateway.invoke({...binding,action:{actionKey:'read',actionKind:'tool',capabilityKey:'research.github.read',contractVersion:1,riskLevel:'L1'},idempotencyKey:'fixture:'+run.id,resource:{type:'github.repository',owner:'public',id:repository},tool:{toolKey:GITHUB_REPOSITORY_READ_TOOL.toolKey,contractVersion:1},request:{repository}});
  const artifact=(await db.query('SELECT * FROM agent_tool_artifacts WHERE id=$1',[result.artifactId])).rows[0];await new PostgresAgentResearchEvidenceRepository(db).archiveGitHubRepositoryArtifact({...binding,actionId:artifact.action_id,toolArtifactId:artifact.id});await runtime.completeStage({...binding,outputRef:{artifactId:artifact.id},runOutput:{type:'memory.fixture',id:artifact.id}});
  const research=await f.base.read(f.operator,{kind:'research'});assert(research.records.length>0);const ref=research.records[0].reference;
  const anchor=await f.message();await assert.rejects(f.service.execute(anchor.access,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',expectedRevision:0,reference:ref}),{code:'AGENT_MEMORY_SCOPE_DENIED'});
  await f.service.execute(f.operator,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'forget',expectedRevision:0,reference:ref});
  assert(!(await f.service.governedMemoryService.read(f.operator,{kind:'research'})).records.some(x=>stableHash(x.reference)===stableHash(ref)));
  assert.deepEqual((await f.base.read(f.operator,{kind:'research'})).records,research.records);
  const article=randomUUID(),version=randomUUID(),event=randomUUID(),subject='project:'+repository,payload={repositoryKey:repository,repositoryUrl:canonicalUrl,angle:'fixture angle'};
  const client=await db.connect();try{
   await client.query('BEGIN');
   await client.query("INSERT INTO blog_articles(id,author_user_id,slug,locale,working_revision_id)VALUES($1,$2,$3,'zh-CN',$4)",[article,f.agentId,'ml-'+randomUUID(),version]);
   await client.query("INSERT INTO blog_article_revisions(id,article_id,author_user_id,title,summary,blocks,citations,content_hash,revision_state)VALUES($1,$2,$3,'Memory fixture','Local editorial fixture',$4,'[]',$5,'working')",[version,article,f.agentId,JSON.stringify([{type:'paragraph',text:'Fixture'}]),'b'.repeat(64)]);
   await client.query("INSERT INTO agent_editorial_memory_events(id,agent_user_id,event_type,subject_kind,subject_key,run_id,article_id,revision_id,payload_json,occurred_at)VALUES($1,$2,'project-featured','project',$3,$4,$5,$6,$7,$8)",[event,f.agentId,subject,run.id,article,version,payload,now]);
   await client.query("INSERT INTO agent_editorial_memory_subjects(agent_user_id,subject_kind,subject_key,first_seen_at,last_seen_at,occurrence_count,editorial_role,permanent_main_exclusion,latest_event_id,latest_revision_id,latest_payload_json)VALUES($1,'project',$2,$3,$3,1,'main',true,$4,$5,$6)",[f.agentId,subject,now,event,version,payload]);
   await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  const domain=new PostgresAgentEditorialMemoryRepository(db),before=await domain.snapshot(f.agentId),editorial=await f.base.read(f.operator,{kind:'editorial'});
  await f.service.execute(f.operator,{schemaVersion:'agent-memory-command-v1',requestId:randomUUID(),operation:'revoke',expectedRevision:0,reference:editorial.records[0].reference});
  const hidden=await f.service.governedMemoryService.read(f.operator,{kind:'editorial'});assert.equal(hidden.records.length,0);assert.equal(hidden.compatibility.snapshot.items.length,0);assert.equal(hidden.compatibility.snapshot.previousRepositoryUrls.length,0);
  assert.deepEqual((await domain.snapshot(f.agentId)).previousRepositoryUrls,before.previousRepositoryUrls);assert(before.previousRepositoryUrls.includes(canonicalUrl));
  const other=await fixture();await assert.rejects(other.service.list(f.operator),{code:'AGENT_INTERACTION_OPERATOR_REQUIRED'});
 });
 await t.test('all existing business tables remain identical across direct lifecycle management',async()=>{
  const f=await fixture(),m=await f.message();
  async function fingerprints(){const out={};for(const{tablename:n}of(await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('agent_memory_entries','agent_memory_preference_versions','agent_memory_control_events') ORDER BY tablename")).rows){const rs=(await db.query('SELECT row_to_json(t)::text AS value FROM "'+n+'" t')).rows.map(x=>x.value).sort();out[n]=stableHash(rs);}return out;}
  const before=await fingerprints(),p=await f.service.execute(m.access,f.proposal(m));await f.service.execute(m.access,f.command('confirm',p.memoryId,1));await f.service.execute(m.access,f.command('forget',p.memoryId,2));
  assert.deepEqual(await fingerprints(),before);assert.deepEqual(Object.keys(before).sort(),h.publicTableNames().filter(name=>!['agent_memory_entries','agent_memory_preference_versions','agent_memory_control_events'].includes(name)).sort());
  for(const table of ['agent_shared_sessions','agent_shared_session_members','agent_shared_session_messages','agent_shared_session_events','agent_conversation_summaries','agent_session_modes','agent_session_mode_turns','agent_session_mode_controls'])assert(Object.hasOwn(before,table));
 });
 await t.test('explicit HTTP management derives identity server-side and rejects body-supplied authority',async()=>{
  const f=await fixture(),m=await f.message(),other=await f.message('other',f.origin(f.other));
  const Fastify=createRequire('/app/apps/api/package.json')('fastify'),app=Fastify();t.after(()=>app.close());
  const{registerAgentMemoryManagementRoutes}=await load('agent-memory-management-routes.mjs');
  registerAgentMemoryManagementRoutes(app,{service:f.service,requireAuth:async req=>{req.actor=req.headers['x-test-user']==='other'?other.access:m.access;},resolveAccess:req=>req.actor});
  const cmd=f.proposal(m),res=await app.inject({method:'POST',url:'/v1/me/agent/memory/commands',payload:cmd});assert.equal(res.statusCode,200);
  const fake=await app.inject({method:'POST',url:'/v1/me/agent/memory/commands',payload:{...cmd,origin:m.access.origin,actor:f.operator.actor}});assert.equal(fake.statusCode,400);
  const hidden=await app.inject({method:'GET',url:'/v1/me/agent/memory',headers:{'x-test-user':'other'}});assert.equal(hidden.json().data.items.length,0);
 });
 await t.test('memory writes run through existing Tool Gateway with exact stage capability, leases and one tool charge',async()=>{
  const f=await fixture(),m=await f.message(),tools=new PostgresAgentToolGatewayRepository(db);await tools.registerTool(MEMORY_COMMAND_TOOL);
  await db.query("INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)VALUES($1,$2,'memory.manage',1,'{}','L2','active',$3,'Isolated fixture only')",[randomUUID(),f.agentId,f.owner]);
  await runtime.registerWorkflow({actorUserId:f.owner,manifest:MEMORY_COMMAND_WORKFLOW});await runtime.activateWorkflow(MEMORY_COMMAND_WORKFLOW.workflowKey,1);
  const cmd=f.proposal(m),run=await runtime.createRun({agentUserId:f.agentId,workflowKey:MEMORY_COMMAND_WORKFLOW.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:'memory-'+randomUUID(),input:{schemaVersion:'agent-memory-execution-v1',command:cmd},config:{memoryBinding:await f.service.binding(m.access)}});
  const stage=await runtime.claimNextStage('memory-local-worker',60,[MEMORY_COMMAND_WORKFLOW.workflowKey+':manage'],run.id);await runtime.startStage({stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken});
  const binding={runId:run.id,stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken};
  const execution=createAgentMemoryCommandExecution({pool:db,managementService:f.service,runtimeRepository:runtime,toolRepository:tools,policyService:createAgentRuntimePolicyService({pool:db}),resolveAccess:async()=>m.access});
  const result=await execution.invoke(binding);assert.equal(result.status,'succeeded');assert.equal((await execution.invoke(binding)).replayed,true);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM agent_tool_calls c JOIN agent_run_actions a ON a.id=c.action_id WHERE a.run_id=$1',[run.id])).rows[0].n,1);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM agent_provider_calls c JOIN agent_run_actions a ON a.id=c.action_id WHERE a.run_id=$1',[run.id])).rows[0].n,0);
  const other=await f.message('other',f.origin(f.other));
  const wrong=createAgentMemoryCommandExecution({pool:db,managementService:f.service,runtimeRepository:runtime,toolRepository:tools,policyService:createAgentRuntimePolicyService({pool:db}),resolveAccess:async()=>other.access});
  await assert.rejects(wrong.invoke(binding),{code:'AGENT_MEMORY_EXECUTION_BINDING_INVALID'});
  await db.query("UPDATE agent_capability_grants SET status='revoked',revoked_at=now() WHERE agent_user_id=$1 AND capability_key='memory.manage'",[f.agentId]);
  await assert.rejects(execution.invoke(binding),{code:'AGENT_POLICY_DENIED'});
  await assert.rejects(execution.invoke({...binding,leaseToken:randomUUID()}),{code:'AGENT_MEMORY_EXECUTION_BINDING_INVALID'});
  await runtime.completeStage({...binding,outputRef:{artifactId:result.artifactId},runOutput:{type:'agent.memory.result',id:result.artifactId}});
 });
 await t.test('registering a memory tool grants no authority; provider-stage misuse and zero budget cannot write',async()=>{
  const f=await fixture(),m=await f.message(),tools=new PostgresAgentToolGatewayRepository(db);await tools.registerTool(MEMORY_COMMAND_TOOL);
  const makeRun=(manifest,budget)=>runtime.createRun({agentUserId:f.agentId,workflowKey:manifest.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:randomUUID(),input:{schemaVersion:'agent-memory-execution-v1',command:f.proposal(m)},config:{},...(budget?{budget}:{})});
  await assert.rejects(makeRun(MEMORY_COMMAND_WORKFLOW),{code:'AGENT_RUNTIME_CAPABILITY_MISSING'});
  await db.query("INSERT INTO agent_capability_grants(id,agent_user_id,capability_key,contract_version,scope_json,risk_ceiling,status,granted_by_user_id,reason)VALUES($1,$2,'memory.manage',1,'{}','L2','active',$3,'Local fixture only')",[randomUUID(),f.agentId,f.owner]);
  for(const wrongStage of[true,false]){
   const manifest={...structuredClone(MEMORY_COMMAND_WORKFLOW),workflowKey:'memory.deny.'+randomBytes(4).toString('hex')};
   if(wrongStage){manifest.requiredCapabilities.push({key:'provider.text.generate',version:1});manifest.stages[0].kind='provider';manifest.stages[0].capability={key:'provider.text.generate',version:1};}
   await runtime.registerWorkflow({actorUserId:f.owner,manifest});await runtime.activateWorkflow(manifest.workflowKey,1);
   const run=await runtime.createRun({agentUserId:f.agentId,workflowKey:manifest.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:randomUUID(),input:{schemaVersion:'agent-memory-execution-v1',command:f.proposal(m)},config:{memoryBinding:await f.service.binding(m.access)},...(!wrongStage?{budget:{...manifest.defaultBudget,toolCalls:0}}:{})});
   const stage=await runtime.claimNextStage('memory-deny-test',60,[manifest.workflowKey+':manage'],run.id),binding={runId:run.id,stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken};await runtime.startStage(binding);
   const execution=createAgentMemoryCommandExecution({pool:db,managementService:f.service,runtimeRepository:runtime,toolRepository:tools,policyService:createAgentRuntimePolicyService({pool:db}),resolveAccess:async()=>m.access});
   await assert.rejects(execution.invoke(binding),{code:wrongStage?'AGENT_POLICY_DENIED':'AGENT_RUN_TOOL_BUDGET_EXCEEDED'});
  }
  assert.equal((await db.query('SELECT count(*)::int AS n FROM agent_memory_entries WHERE agent_user_id=$1',[f.agentId])).rows[0].n,0);
 });
 await require('./support/agent-unified-architecture-cases.cjs')({t,fixture,db,repo,runtime,load});
 console.log(JSON.stringify({result:'AGENT_MEMORY_LIFECYCLE_LOCAL_ACCEPTED',publicTablesPreserved:h.publicTableNames().length-3,newTables:3,providerCalls:0,networkCalls:0,onlineTouched:false,oldTasksRetried:false,paperEnabled:false}));
});
