import fs from 'node:fs';
import crypto from 'node:crypto';
import {createRuntime,migrationDirectory} from '../apps/api/src/runtime.mjs';
import {applyMigrations} from '../apps/api/src/migrations.mjs';
import {createAgentAccountService} from '../apps/api/src/agent-account-service.mjs';
import {PostgresAgentAccountRepository} from '../apps/api/src/agent-account-repository.mjs';
const s=JSON.parse(fs.readFileSync('/config/production-entry.private.json','utf8'));
const mode=process.argv[2];
if(!['--initialize','--serve'].includes(mode)||s.schemaVersion!=='local-production-entry-v1'||process.env.NODE_ENV!=='test'||new URL(process.env.DATABASE_URL).pathname!=='/qa_ledger_test_'+s.id)throw Error('ISOLATED_FORMAL_ENTRY_REQUIRED');
const application=createRuntime({env:mode==='--initialize'?{...process.env,AGENT_INTERACTIONS_ENABLED:'false',AGENT_UNIFIED_ARCHITECTURE_MODE:'legacy'}:process.env,loadTrustedRules:false}),pool=application.database.pool;
try{
 if(mode==='--initialize'){
 await applyMigrations(pool,migrationDirectory);
 if((await pool.query('SELECT count(*)::int n FROM users')).rows[0].n!==0)throw Error('FRESH_ISOLATED_DATABASE_REQUIRED');
 await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Local formal operator','admin'),($2,'Local formal participant','user'),($3,'Other local participant','user')",[s.ownerId,s.userId,s.otherId]);
 const a=await createAgentAccountService({repository:new PostgresAgentAccountRepository(pool),authorizeOperator:async()=>true}).provision({userId:s.ownerId},{provisionKey:'formal-entry-'+s.id,displayName:'小墨鱼',handle:'formal-'+s.id.slice(0,12),badgeLabel:'AI 助手',operatorLabel:'Local formal acceptance',capabilities:['blog:auto-publish'],metadata:{localAcceptance:true}});
 for(const [user,token]of[[s.userId,s.userToken],[s.otherId,s.otherToken],[s.ownerId,s.ownerToken]]){
  const grant=crypto.randomUUID();await pool.query("INSERT INTO device_grants(id,user_id,device_label,client_kind,authenticated_at,expires_at)VALUES($1,$2,'Local formal acceptance','browser',now(),now()+interval '2 hours')",[grant,user]);
  await pool.query("INSERT INTO access_tokens(id,token_hash,grant_id,expires_at)VALUES($1,$2,$3,now()+interval '2 hours')",[crypto.randomUUID(),crypto.createHash('sha256').update(token).digest(),grant]);
 }
 console.log(JSON.stringify({result:'LOCAL_FORMAL_DATABASE_READY',agentId:a.agentUserId}));await application.app.close();
 }else{
 await application.app.listen({host:'0.0.0.0',port:3090});
 console.log(JSON.stringify({result:'LOCAL_FORMAL_API_READY',labId:s.id,agentId:s.agentId,productionTouched:false}));
 const stop=async()=>{await application.app.close();};process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }
}catch(e){console.error(JSON.stringify({code:e.code??'LOCAL_FORMAL_API_FAILED'}));await application.app.close();process.exitCode=1;}
