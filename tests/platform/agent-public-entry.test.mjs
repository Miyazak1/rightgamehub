import test from 'node:test';import assert from 'node:assert/strict';
import {createRuntime} from '../../apps/api/src/agent-public-runtime.mjs';
import {loadConfig} from '../../apps/api/src/agent-public-config.mjs';
import {createRuntime as defaultRuntime} from '../../apps/api/src/runtime.mjs';
import {loadConfig as defaultConfig} from '../../apps/api/src/config.mjs';
const env={NODE_ENV:'test',DATABASE_URL:'postgresql://synthetic@127.0.0.1:5432/never_connect',OTP_HMAC_KEY:'fixture-hmac-value-with-at-least-thirty-two-characters',PRACTICE_ENABLED:'false',GAME_SHARE_SITE_ORIGIN:'https://fixture.invalid'};
test('public configuration rejects enabling excluded domains even with interactions disabled',()=>{
 assert.strictEqual(defaultRuntime,createRuntime);assert.strictEqual(defaultConfig,loadConfig);
 for(const key of ['PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED','PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED'])assert.throws(()=>loadConfig({...env,[key]:'true'}),/AGENT_PUBLIC_DOMAIN_DISABLED_REQUIRED/);
 assert.equal(loadConfig(env).nodeEnv,'test');
});
test('full public root construction preserves an explicitly supplied pool without querying or running work',async()=>{
 let queries=0,closed=0;const database={pool:{query(){queries++;throw Error('CONSTRUCTION_MUST_NOT_QUERY');},connect(){queries++;throw Error('CONSTRUCTION_MUST_NOT_CONNECT');}},ping(){throw Error('PING_NOT_REQUESTED');},close(){closed++;}};
 const runtime=createRuntime({env,database,loadTrustedRules:false,mailer:{sendVerificationCode(){throw Error('MAIL_NOT_REQUESTED');}}});
 assert(runtime.agentPublicManagement);assert(runtime.agentAccountService);assert(runtime.blogService);assert(runtime.researchTopicService);assert(runtime.changeRadarService);assert(runtime.agentCapabilityExecutionService);assert.equal(runtime.agentPublicComposition,null);
 assert.equal(queries,0);await runtime.app.close();assert.equal(closed,0);assert.equal(queries,0);
});
