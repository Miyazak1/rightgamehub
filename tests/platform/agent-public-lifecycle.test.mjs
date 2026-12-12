import test from 'node:test';import assert from 'node:assert/strict';
import {createBackgroundTaskScope} from '../../apps/api/src/background-task-scope.mjs';
import {createAgentBlogAutomation} from '../../apps/api/src/agent-blog-automation.mjs';
import {createChangeRadarWorker} from '../../apps/api/src/change-radar-service.mjs';
import {createResearchTopicWorker} from '../../apps/api/src/research-topic-service.mjs';
import {createGuessBaikeAutomation} from '../../apps/api/src/guess-baike-automation.mjs';
import {createStorageCapacityService} from '../../apps/api/src/storage-capacity-service.mjs';
import {createRuntime} from '../../apps/api/src/agent-public-runtime.mjs';
import {createPracticeWorker} from '../../apps/api/src/practice/service.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const turn=()=>new Promise(resolve=>setImmediate(resolve)),quiet={error(){},warn(){}};
async function remainsPending(promise){let complete=false;promise.then(()=>{complete=true;},()=>{complete=true;});await turn();assert.equal(complete,false,'Stop must wait for the active callback');}

test('full application close waits for management drain before its owned database closes',async()=>{
 const runtime=createRuntime({env:{NODE_ENV:'test',DATABASE_URL:'postgresql://synthetic@127.0.0.1/never_connect',OTP_HMAC_KEY:'fixture-hmac-value-with-at-least-thirty-two-characters',PRACTICE_ENABLED:'false'},loadTrustedRules:false});
 const hold=deferred();let databaseClosed=0,stops=0;const closeDatabase=runtime.database.close.bind(runtime.database);runtime.database.close=async()=>{databaseClosed++;await closeDatabase();};runtime.agentPublicManagement.automation.stop=()=>{stops++;return hold.promise;};
 const closed=runtime.app.close();await remainsPending(closed);assert.equal(databaseClosed,0);assert.equal(stops,1);assert.strictEqual(runtime.agentPublicManagement.close(),runtime.agentPublicManagement.close());hold.resolve();await closed;assert.equal(databaseClosed,1);assert.equal(stops,1);
});

test('practice stop drains an in-flight lease renewal before releasing ownership',async t=>{
 t.mock.timers.enable({apis:['setInterval']});const generation=deferred(),renewal=deferred(),entered=deferred();let renews=0,published=0;
 const worker=createPracticeWorker({repository:{async claim(){return{id:'new-practice',config:{count:1}};},async available(){return[];},async unseen(){return true;},async renew(){renews++;return renewal.promise;},async publish(){published++;},async fail(){throw Error('CONTROLLED_NEW_BATCH_MUST_COMPLETE');}},engine:{async generate(){entered.resolve();return generation.promise;}},logger:quiet});
 const work=worker.runOnce();await entered.promise;t.mock.timers.tick(20000);await turn();assert.equal(renews,1);const stopped=worker.stop();generation.resolve({identityKey:'new-question'});await remainsPending(stopped);assert.equal(published,1);renewal.resolve();await Promise.all([work,stopped]);t.mock.timers.tick(40000);await turn();assert.equal(renews,1);
});

test('background scope closes admission synchronously, drains accepted callbacks and permits explicit restart',async()=>{
 const scope=createBackgroundTaskScope(),hold=deferred();let runs=0;const first=scope.run(async()=>{runs++;await hold.promise;});await turn();const stopped=scope.stop();assert.equal(scope.accepting,false);await scope.run(()=>{runs++;});assert.equal(runs,1);assert.throws(()=>scope.resume(),/BACKGROUND_DRAIN_IN_PROGRESS/);await remainsPending(stopped);hold.resolve();await Promise.all([first,stopped]);scope.resume();await scope.run(()=>{runs++;});assert.equal(runs,2);await scope.stop();
});
test('background drain reports a rejected accepted callback without losing ownership',async()=>{
 const scope=createBackgroundTaskScope(),hold=deferred(),work=scope.run(()=>hold.promise);work.catch(()=>{});await turn();const stopped=scope.stop();hold.reject(Error('CONTROLLED_FAILURE'));await assert.rejects(stopped,error=>error instanceof AggregateError&&error.errors[0].message==='CONTROLLED_FAILURE');scope.resume();await scope.stop();
});
test('legacy blog manual wake and timer share the same draining scope',async()=>{
 const hold=deferred(),entered=deferred();let claims=0;
 const service=createAgentBlogAutomation({repository:{async enqueueDue(){return null;},async claimNext(){claims++;entered.resolve();return hold.promise;},async loadSecret(){return{};},async queueManual(){return{id:'new-controlled-run'};}},vault:{available:true,decrypt(){return'synthetic';}},writer:{async listModels(){return[{id:'fixture'}];}},logger:quiet,pollMs:60000});
 await service.runNow({userId:'11111111-1111-4111-8111-111111111111',profile:{role:'admin'}},'22222222-2222-4222-8222-222222222222');await new Promise(resolve=>setTimeout(resolve,20));await entered.promise;
 const stopped=service.stop();await remainsPending(stopped);service.wake();await service.runOnce();assert.equal(claims,1);hold.resolve(null);await stopped;await new Promise(resolve=>setTimeout(resolve,25));assert.equal(claims,1);
});
for(const [label,factory]of [['change radar',createChangeRadarWorker],['research scheduler',createResearchTopicWorker]])test(label+' stop drains the active tick and does not rearm',async()=>{
 const hold=deferred(),entered=deferred();let runs=0;const worker=factory({service:{async processDue(){runs++;entered.resolve();await hold.promise;return[];}},logger:quiet,intervalMs:60000});worker.start();await entered.promise;const stopped=worker.stop();await remainsPending(stopped);if(worker.runOnce)await worker.runOnce();assert.equal(runs,1);hold.resolve();await stopped;if(worker.status)assert.equal(worker.status().running,false);await turn();assert.equal(runs,1);
});
test('guess automation drains response and persistence before stop resolves',async()=>{
 const response=deferred(),entered=deferred();let finished=0,requests=0;
 const service=createGuessBaikeAutomation({repository:{async startAutomationRun(){},async automationSnapshot(){return{puzzles:[],schedules:[]};},async finishAutomationRun(){finished++;}},fetchImpl:async()=>{requests++;entered.resolve();return response.promise;},logger:quiet});
 const work=service.runOnce();await entered.promise;const stopped=service.stop();await remainsPending(stopped);assert.equal(finished,0);await service.runOnce();assert.equal(requests,1);response.resolve({ok:true,async json(){return{query:{pages:[]}};}});await Promise.all([work,stopped]);assert.equal(finished,1);
});
test('storage monitor stop during initial inspection prevents a late interval',async()=>{
 const hold=deferred(),entered=deferred();let inspections=0;
 const service=createStorageCapacityService({roots:{fixture:'/tmp'},statFilesystem:async()=>{inspections++;entered.resolve();await hold.promise;return{totalBytes:100000000000,availableBytes:90000000000,usedBytes:10000000000,deviceId:'fixture'};},logger:quiet,monitorIntervalMs:5});
 const started=service.start();await entered.promise;const stopped=service.stop();await remainsPending(stopped);hold.resolve();await Promise.all([started,stopped]);const after=inspections;await new Promise(resolve=>setTimeout(resolve,25));assert.equal(inspections,after);await service.stop();
});
