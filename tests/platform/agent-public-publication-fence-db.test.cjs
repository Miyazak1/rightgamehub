const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createRequire}=require('node:module'),{pathToFileURL}=require('node:url'),path=require('node:path');
const {spawn}=require('node:child_process'),{once}=require('node:events'),{createInterface}=require('node:readline');
const h=require('./support/researcher-qa-db.cjs'),root=path.resolve(__dirname,'../..');
const pg=createRequire(path.join(root,'apps/api/package.json'))('pg');
const fenceUrl=pathToFileURL(path.join(root,'shared/publication-fence.mjs')).href;
const busy=error=>error.code==='AGENT_PUBLIC_RELEASE_WINDOW_BUSY'&&error.statusCode===503;

test('public release fence across processes and databases; admission leaves old work unchanged',
 {skip:!h.enabled,timeout:120000},async t=>{
 const {admin}=await h.setup();
 const fence=await import(fenceUrl),nonce=crypto.randomBytes(12).toString('hex');
 const role='fence_owner_'+nonce,qqDatabase='qa_qq_fence_'+nonce;
 await admin.query('CREATE ROLE '+role+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE');
 await admin.query('CREATE DATABASE '+qqDatabase+' OWNER '+role);
 await admin.query('GRANT USAGE ON SCHEMA public TO '+role);
 await admin.query('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO '+role);
 await admin.query('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO '+role);
 const apiUrl=new URL(process.env.QA_LEDGER_TEST_URL);apiUrl.username=role;
 const qqUrl=new URL(apiUrl);qqUrl.pathname='/'+qqDatabase;
 const apiPool=new pg.Pool({connectionString:apiUrl.href,max:5}),qqPool=new pg.Pool({connectionString:qqUrl.href,max:3});
 t.after(async()=>{try{await Promise.all([apiPool.end(),qqPool.end()]);await admin.query('DROP DATABASE '+qqDatabase+' WITH (FORCE)');await admin.query('DROP OWNED BY '+role);await admin.query('DROP ROLE '+role);}finally{await admin.end();}});
 assert.deepEqual((await apiPool.query('SELECT rolsuper,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0],{rolsuper:false,rolcreatedb:false,rolcreaterole:false});
 const {createAgentAccountService}=await h.load('agent-account-service.mjs'),{PostgresAgentAccountRepository}=await h.load('agent-account-repository.mjs');
 const owner=crypto.randomUUID();await admin.query("INSERT INTO users(id,display_name,role)VALUES($1,'Isolated fence owner','admin')",[owner]);
 const account=await createAgentAccountService({repository:new PostgresAgentAccountRepository(admin),authorizeOperator:async()=>true}).provision({userId:owner},{provisionKey:'fence-'+nonce,displayName:'Fence fixture',handle:'fence-'+nonce,badgeLabel:'AI 助手',operatorLabel:'Fixture',capabilities:['blog:auto-publish'],metadata:{}});
 const {PostgresAgentRuntimeRepository}=await h.load('agent-runtime-repository.mjs'),runtime=new PostgresAgentRuntimeRepository(apiPool);
 const manifest={schemaVersion:'agent-workflow-v1',workflowKey:'fence.fixture.'+nonce,workflowVersion:1,inputSchema:'fence-input-v1',outputSchema:'fence-output-v1',requiredCapabilities:[],defaultBudget:{providerCalls:0,toolCalls:0,inputTokens:0,outputTokens:0,wallClockSeconds:30},stages:[{key:'respond',kind:'deterministic',dependsOn:[],maxAttempts:1,timeoutSeconds:20}]};
 await runtime.registerWorkflow({actorUserId:owner,manifest});await runtime.activateWorkflow(manifest.workflowKey,1);
 const request={agentUserId:account.agentUserId,workflowKey:manifest.workflowKey,workflowVersion:1,triggerKind:'manual',idempotencyKey:'fence-'+nonce,input:{fixture:true}};
 const {PostgresAgentInteractionRepository}=await h.load('agent-interaction-repository.mjs'),interactions=new PostgresAgentInteractionRepository(apiPool);
 const {PostgresAgentBlogPublicScheduleRepository}=await h.load('agent-blog-public-schedule.mjs'),publicSchedule=new PostgresAgentBlogPublicScheduleRepository(apiPool);
 const {PostgresAgentBlogPrivateScheduleRepository}=await h.load('agent-blog-private-schedule.mjs'),privateSchedule=new PostgresAgentBlogPrivateScheduleRepository(apiPool);
 const {QQRepository}=await import(pathToFileURL(path.join(root,'apps/qq-channel/src/repository.mjs')));
 const qq=new QQRepository(qqPool,{channelId:'fence-'+nonce,policyHash:'fixture-'+nonce});await qq.initialize();
 const snapshot=async()=>{
  const tables=['agent_runs','agent_run_stages','agent_runtime_outbox','agent_run_actions','agent_interactions','agent_interaction_events','agent_provider_calls','agent_budget_reservations','agent_capability_grants','agent_schedules','agent_schedule_fires'];
  const rows={};for(const table of tables)rows[table]=(await admin.query('SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,\'[]\')) hash FROM '+table+' t')).rows[0].hash;
  rows.qq=(await qqPool.query("SELECT md5(COALESCE(jsonb_agg(to_jsonb(t))::text,'[]')) hash FROM mooyu_qq.events t")).rows[0].hash;
  return rows;
 };
 await t.test('a transaction in flight prevents publication and releases the first database lock',async()=>{
  const c=await apiPool.connect();try{await c.query('BEGIN');await fence.assertPublicWorkAdmission(c);await assert.rejects(fence.acquirePublicReleaseFence({apiPool,qqPool}),busy);
   const q=await qqPool.connect();try{await q.query('BEGIN');assert.equal(await fence.tryPublicWorkAdmission(q),true);await q.query('ROLLBACK');}finally{q.release();}
  }finally{await c.query('ROLLBACK');c.release();}
 });
 await t.test('QQ work session blocks publication until the complete tick releases its connection',async()=>{
  let entered,finish;const ready=new Promise(r=>entered=r),wait=new Promise(r=>finish=r);
  const work=qq.locked(async()=>{entered();await wait;return{done:true};});await ready;
  try{await assert.rejects(fence.acquirePublicReleaseFence({apiPool,qqPool}),busy);}finally{finish();}
  assert.deepEqual(await work,{done:true});
 });
 await t.test('separate publisher process blocks API, QQ, scheduler and node admission without changing rows',async()=>{
  const script=`import pg from 'pg';import{createInterface}from'node:readline';import{acquirePublicReleaseFence}from ${JSON.stringify(fenceUrl)};let owner,api,qq;for await(const line of createInterface({input:process.stdin})){const m=JSON.parse(line);try{if(m.action==='acquire'){api=new pg.Pool({connectionString:m.api});qq=new pg.Pool({connectionString:m.qq});owner=await acquirePublicReleaseFence({apiPool:api,qqPool:qq});console.log(JSON.stringify(await owner.assertHeld()));}else if(m.action==='release'){await owner.release();await api.end();await qq.end();console.log(JSON.stringify({released:true}));break;}}catch(e){console.log(JSON.stringify({error:/^[A-Z0-9_]+$/.test(e.code??'')?e.code:'FENCE_CHILD_FAILED'}));break;}}`;
  const child=spawn(process.execPath,['--input-type=module','-e',script],{cwd:path.join(root,'apps/api'),stdio:['pipe','pipe','pipe'],windowsHide:true});let stderr='';child.stderr.on('data',b=>stderr+=b);
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const next=async()=>{const result=await Promise.race([lines.next(),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('FENCE_CHILD_TIMEOUT')),10000);timer.unref();})]);assert.equal(result.done,false);return JSON.parse(result.value);};
  const before=await snapshot();
  try{
   child.stdin.write(JSON.stringify({action:'acquire',api:apiUrl.href,qq:qqUrl.href})+'\n');assert.equal((await next()).held,true);
   await assert.rejects(runtime.createRun(request),busy);
   await assert.rejects(interactions.accept({agentId:account.agentUserId,origin:{channel:'qq',actorRef:'fence',conversationRef:'fixture',eventRef:'new'},input:{message:'fixture'}}),busy);
   assert.equal(await runtime.claimNextStage('fence-worker'),null);
   assert.equal(await runtime.claimNextPlacedStage({nodeId:crypto.randomUUID(),ownerUserId:owner,grantId:crypto.randomUUID()}),null);
   assert.equal(await runtime.claimNextOutbox('fence-outbox'),null);
   assert.equal(await interactions.claim(account.agentUserId,'message'),null);
   assert.equal(await publicSchedule.claimDue(),null);assert.equal(await privateSchedule.claimDue(),null);
   await assert.rejects(qq.accept({messageId:'1',userId:'fixture',text:'fixture'}),busy);
   await assert.rejects(qq.locked(()=>assert.fail('must not enter tick')),busy);
   const {assertQQStartupWindow}=await import(pathToFileURL(path.join(root,'apps/qq-channel/src/startup-window.mjs')));await assert.rejects(assertQQStartupWindow({pool:qqPool}),busy);
   const {assertPublicStartupWindow}=await h.load('agent-public-startup-window.mjs');await assert.rejects(assertPublicStartupWindow({pool:apiPool}),busy);
   assert.deepEqual(await snapshot(),before);
   child.stdin.end(JSON.stringify({action:'release'})+'\n');assert.equal((await next()).released,true);if(child.exitCode===null)await once(child,'exit');assert.equal(child.exitCode,0);assert.equal(stderr,'');
  }finally{if(child.exitCode===null){child.kill();await once(child,'exit');}}
  const run=await runtime.createRun(request);assert.equal(run.status,'queued');
  const message=await runtime.claimNextOutbox('fence-outbox');assert.equal(message.payload.runId,run.id);await runtime.deliverOutbox({outboxId:message.id,leaseToken:message.leaseToken});
  const stage=await runtime.claimNextStage('fence-worker',60,null,run.id);await runtime.startStage({stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken});await runtime.completeStage({stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken,outputRef:{fixture:true},runOutput:{type:'fence.fixture',id:crypto.randomUUID()}});
 });
 await t.test('terminal and unknown pending outbox rows stay byte-identical and unclaimed',async()=>{
  const run=await runtime.createRun({...request,idempotencyKey:'retained-'+nonce});const stage=await runtime.claimNextStage('terminal-worker',60,null,run.id);
  await runtime.startStage({stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken});await runtime.completeStage({stageId:stage.id,workerId:stage.leasedBy,leaseToken:stage.leaseToken,outputRef:{fixture:true},runOutput:{type:'fence.fixture',id:crypto.randomUUID()}});
  const {readPublicOutboxWindow}=await h.load('agent-public-outbox-window.mjs'),{assertPublicStartupWindow}=await h.load('agent-public-startup-window.mjs');
  const retained=await readPublicOutboxWindow(apiPool);assert.equal(retained.retained,1);assert.equal(retained.blocking,0);assert.equal(retained.eventsModified,false);
  assert.equal((await assertPublicStartupWindow({pool:apiPool})).clear,true);
  const unknown=crypto.randomUUID();await admin.query("INSERT INTO agent_runtime_outbox(id,aggregate_type,aggregate_id,event_type,dedupe_key,payload_json)VALUES($1,'run',$2,'fixture.unknown',$3,'{}')",[unknown,run.id,'unknown-'+nonce]);
  const before=await snapshot();assert.equal(await runtime.claimNextOutbox('terminal-worker'),null);const review=await readPublicOutboxWindow(apiPool);assert.equal(review.retained,1);assert.equal(review.blocking,1);
  await assert.rejects(assertPublicStartupWindow({pool:apiPool}),error=>error.code==='AGENT_PUBLIC_STARTUP_WORK_REVIEW_REQUIRED'&&error.counts.agent_runtime_outbox===1);assert.deepEqual(await snapshot(),before);
 });
 await t.test('owner release is idempotent, ownership is checked, and lost backend locks are not reused',async()=>{
  let owner=await fence.acquirePublicReleaseFence({apiPool,qqPool});assert.equal((await owner.assertHeld()).held,true);await owner.release();await owner.release();await assert.rejects(owner.assertHeld(),/OWNERSHIP_LOST/);
  owner=await fence.acquirePublicReleaseFence({apiPool,qqPool});
  const pid=(await admin.query("SELECT pid FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock' AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid=($1::bigint >> 32)::oid AND objid=($1::bigint & 4294967295)::oid AND objsubid=1",[fence.PUBLICATION_FENCE_KEY])).rows[0].pid;
  await admin.query('SELECT pg_terminate_backend($1)',[pid]);await new Promise(r=>setTimeout(r,20));await assert.rejects(owner.assertHeld());await owner.release();
  const fresh=await fence.acquirePublicReleaseFence({apiPool,qqPool});assert.equal((await fresh.assertHeld()).held,true);await fresh.release();
 });
 await t.test('lost lock replies and rollback failure destroy the uncertain connection',async()=>{
  function faultPool(pool,needle,{after=false}={}){
   const observed={destroyed:null};return{observed,async connect(){const c=await pool.connect();return{
    on:(...a)=>c.on(...a),removeListener:(...a)=>c.removeListener(...a),
    async query(sql,...args){if(typeof sql==='string'&&sql.includes(needle)){if(after)await c.query(sql,...args);throw Error('ISOLATED_REPLY_LOSS');}return c.query(sql,...args);},
    release(destroy){observed.destroyed=destroy;c.release(destroy);},
   };}};
  }
  const dropped=faultPool(apiPool,'pg_try_advisory_lock(',{after:true});
  await assert.rejects(fence.acquirePublicReleaseFence({apiPool:dropped,qqPool}),/ACQUISITION_UNCERTAIN/);assert.equal(dropped.observed.destroyed,true);
  const workDropped=faultPool(qqPool,'pg_try_advisory_lock_shared(',{after:true}),faultQQ=new QQRepository(workDropped,qq.config);
  await assert.rejects(faultQQ.locked(()=>assert.fail('uncertain lock must not enter work')),/ISOLATED_REPLY_LOSS/);assert.equal(workDropped.observed.destroyed,true);
  const {withTransaction}=await h.load('database.mjs'),rollback=faultPool(apiPool,'ROLLBACK');
  await assert.rejects(withTransaction(rollback,async c=>{await fence.assertPublicWorkAdmission(c);throw Error('ISOLATED_ACTION_FAILURE');}),/ISOLATED_ACTION_FAILURE/);assert.equal(rollback.observed.destroyed,true);
  await new Promise(r=>setTimeout(r,30));const fresh=await fence.acquirePublicReleaseFence({apiPool,qqPool});assert.equal((await fresh.assertHeld()).held,true);await fresh.release();
 });
 await t.test('QQ entry refuses retained queued work without changing login, history or attempts',async()=>{
  const {assertQQStartupWindow}=await import(pathToFileURL(path.join(root,'apps/qq-channel/src/startup-window.mjs')));
  assert.equal((await assertQQStartupWindow({pool:qqPool})).clear,true);
  await qqPool.query("INSERT INTO mooyu_qq.messages(channel_id,message_id,user_id,input_text,fingerprint)VALUES($1,'retained-1','fixture','retained fixture','fixture')",[qq.id]);
  const read=async()=>(await qqPool.query("SELECT to_jsonb(m) row FROM mooyu_qq.messages m WHERE channel_id=$1 ORDER BY message_id",[qq.id])).rows;
  const before=await read();await assert.rejects(assertQQStartupWindow({pool:qqPool}),error=>error.code==='QQ_PUBLIC_RETAINED_WORK_REVIEW_REQUIRED'&&error.counts.messages===1);assert.deepEqual(await read(),before);
 });
});
