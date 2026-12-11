// Disposable, ordinary-owner database and real application for host browser checks.
import fs from 'node:fs';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {admin,root} from './agent-common-contract-fixtures.mjs';
import {setup,snapshot,protectedTables} from './agent-public-assembly-fixtures.mjs';
import {createRuntime} from '../../apps/api/src/runtime.mjs';
if(process.env.PUBLIC_CLIENT_LAB!=='1')throw Error('EXPLICIT_DISPOSABLE_CLIENT_LAB_REQUIRED');
const role='qa_client_'+randomBytes(8).toString('hex'),database='qa_client_'+randomBytes(16).toString('hex');
let pool,runtime,worker;
const {Pool}=createRequire('/app/apps/api/package.json')('pg');
try{
 await admin.query('CREATE ROLE "'+role+'" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 await admin.query('CREATE DATABASE "'+database+'" OWNER "'+role+'"');
 const url=new URL(process.env.QA_LEDGER_TEST_URL);url.username=role;url.pathname='/'+database;pool=new Pool({connectionString:url.href,max:6});
 const fixture=await setup(pool,'stream90'),tables=protectedTables.filter(t=>!['device_grants','access_tokens'].includes(t)),before=await snapshot(pool,tables);
 const env={...fixture.env,NODE_ENV:'test',DATABASE_URL:url.href,OTP_HMAC_KEY:randomBytes(32).toString('hex'),PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',REDIS_URL:'redis://127.0.0.1:6379'};
 for(const key of ['QUARANTINE_ROOT','AVATAR_ROOT','COVER_ROOT','RUNTIME_ROOT','VALIDATOR_ROOT','BUILDER_ROOT','SOURCE_BUILD_WORKING_ROOT','RULE_BUILDER_ROOT','RULE_BUILD_WORKING_ROOT','COMMUNITY_MEDIA_ROOT','COMMUNITY_PROCESSOR_ROOT'])env[key]='/tmp/public-client/'+key.toLowerCase();
 runtime=createRuntime({env,loadTrustedRules:false});await runtime.app.ready();runtime.researchTopicWorker.start();
 worker=runtime.agentPublicComposition.createWorker();await worker.start();await runtime.app.listen({host:'0.0.0.0',port:3090});
 fs.mkdirSync('/result/private',{recursive:true});
 fs.writeFileSync('/result/private/production-entry.private.json',JSON.stringify({id:process.env.PUBLIC_CLIENT_LAB_ID,userId:fixture.owner,userToken:fixture.tokens[fixture.owner],ownerToken:fixture.tokens[fixture.owner],otherToken:fixture.tokens[fixture.member],otherAdminToken:fixture.tokens[fixture.other],agentId:fixture.agent}));
 fs.writeFileSync('/result/ready.json',JSON.stringify({ready:true,ordinaryDatabaseOwner:role,agentId:fixture.agent}));
 while(!fs.existsSync('/result/finish.json'))await new Promise(resolve=>setTimeout(resolve,200));
 const after=await snapshot(pool,tables);if(JSON.stringify(before)!==JSON.stringify(after))throw Error('CLIENT_CHANGED_EXISTING_AUTHORITY_BUDGET_OR_HISTORY');
 await worker.close();worker=null;await runtime.app.close();runtime=null;
 fs.writeFileSync('/result/server-acceptance.json',JSON.stringify({result:'PUBLIC_CLIENT_REAL_BACKEND_PRESERVATION_ACCEPTED',ordinaryDatabaseOwner:true,protectedTables:tables,sourceRoot:root,existingAuthorityBudgetPlanHistoryPreserved:true,modelsInvoked:false,oldTasksRetried:false},null,2));
}finally{
 await worker?.close();await runtime?.app.close();await pool?.end();await admin.query('DROP DATABASE IF EXISTS "'+database+'"');await admin.query('DROP ROLE IF EXISTS "'+role+'"');await admin.end();
}
