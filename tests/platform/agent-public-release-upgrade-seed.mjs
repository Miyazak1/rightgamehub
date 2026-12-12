// Genuine unadopted 169-history source. No public SQL unit is marked applied.
import fs from 'node:fs';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {randomBytes} from 'node:crypto';
import {seedUnadoptedLegacy169,snapshot} from './agent-public-unadopted-legacy-fixture.mjs';import {admin} from './agent-common-contract-fixtures.mjs';
const {Pool}=createRequire('/app/apps/api/package.json')('pg'),url=new URL(process.env.PUBLIC_QQ_API_DATABASE_URL??'http://invalid');
assert.equal(url.hostname,'postgres');assert.equal(url.username,'qa_public_qq');assert.match(url.pathname,/^\/qa_public_qq_api_[a-f0-9]{16}$/);
const pool=new Pool({connectionString:url.href,max:3});
try{
 assert.equal((await pool.query("SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'")).rows[0].n,0);
 assert.deepEqual(Object.values((await pool.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0]),[false,false,false,false]);
 const f=await seedUnadoptedLegacy169(pool);
 for(const actor of ['100000003','100000004'])await pool.query("INSERT INTO agent_channel_participants(agent_user_id,channel,actor_ref,can_invoke,updated_by_user_id)VALUES($1,'qq',$2,true,$3)",[f.agent,actor,f.owner]);
 const env={...f.env,NODE_ENV:'test',DATABASE_URL:url.href,OTP_HMAC_KEY:randomBytes(32).toString('hex'),API_HOST:'0.0.0.0',API_PORT:'3090',REDIS_URL:'redis://redis:6379',PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',GAME_SHARE_SITE_ORIGIN:'https://fixture.invalid',QQ_ADMIN_ENABLED:'true',QQ_ADMIN_AGENT_USER_ID:f.agent,QQ_ADMIN_ORIGIN:'http://qq-control:6780',QQ_ADMIN_SECRET_FILE:'/config/channel.reference'};
 const raw={enabled:true,deployment:'server',botId:'100000001',groupId:'100000002',allowedUsers:['100000003','100000004'],port:6700,dailyCalls:31,dailyTokens:90000,userDailyCalls:9,userMinuteMessages:10,groupMinuteMessages:30};
 const qqEnv={QQ_ADMIN_ENABLED:'true',QQ_ADMIN_AGENT_USER_ID:f.agent,QQ_ADMIN_SECRET_FILE:'/config/channel.reference',QQ_AGENT_INTERACTIONS_ENABLED:'true',QQ_AGENT_CONTEXT_ENABLED:'true',QQ_AGENT_SHARED_QUOTES_ENABLED:'true',QQ_AGENT_BANTER_ENABLED:'false',QQ_AGENT_API_URL:'http://api:3090',QQ_ACCESS_TOKEN:randomBytes(32).toString('hex'),QQ_DATABASE_URL:process.env.PUBLIC_QQ_CHANNEL_DATABASE_URL,...Object.fromEntries(Object.keys(env).filter(k=>/PAPER/.test(k)).map(k=>[k,'false']))};
 for(const [file,value]of [['api.private.env',env],['qq.private.env',qqEnv]]){assert(Object.values(value).every(v=>typeof v==='string'&&!/[\r\n\0]/.test(v)));fs.writeFileSync('/result/'+file,Object.entries(value).map(([k,v])=>k+'='+v).join('\n')+'\n',{flag:'wx',mode:0o600});}
 fs.writeFileSync('/result/channel.reference',randomBytes(32).toString('hex'),{flag:'wx',mode:0o444});
 fs.writeFileSync('/result/qq-fixture.json',JSON.stringify(raw),{flag:'wx',mode:0o444});
 const oldRows={};for(const {tablename:table}of(await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows){assert.match(table,/^[a-z_][a-z0-9_]*$/);const rows=(await pool.query('SELECT coalesce(jsonb_agg(to_jsonb(t)),\'[]\'::jsonb) rows FROM public."'+table+'" t')).rows[0].rows;assert(rows.length<=1000);oldRows[table]=rows;}
 fs.writeFileSync('/result/integration.private.json',JSON.stringify({schemaVersion:'public-qq-integration-v1',agentId:f.agent,apiDatabaseUrl:url.href,before:await snapshot(pool),oldRows,sourceInitialization:f.sourceInitialization}),{flag:'wx',mode:0o444});
 console.log(JSON.stringify({result:'PUBLIC_RELEASE_UPGRADE_SOURCE_SEEDED',ordinaryDatabaseRole:true,publicLineageAbsent:true,legacyHistoryRows:169,modelsInvoked:false}));
}finally{await pool.end();await admin.end();}
