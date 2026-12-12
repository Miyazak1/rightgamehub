// Seed only a brand-new ordinary-owner database. Run inside the exact source
// application image, so the source really has its own older metadata release.
import fs from 'node:fs';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {randomBytes} from 'node:crypto';
import {admin} from './agent-common-contract-fixtures.mjs';import {setup} from './agent-public-assembly-fixtures.mjs';
const {Pool}=createRequire('/app/apps/api/package.json')('pg'),url=new URL(process.env.PUBLIC_HANDOVER_SOURCE_URL),origin=process.env.PUBLIC_HANDOVER_SOURCE_ORIGIN??'stream90';
assert.match(url.hostname,/^public-application-handover-[a-f0-9]{14}-api-database$/);assert.equal(url.username,'qa_handover_owner');assert.equal(url.pathname,'/qa_handover_api');assert(['stream90','legacy169'].includes(origin));
const pool=new Pool({connectionString:url.href,max:3});
try{
 assert.equal((await pool.query("SELECT count(*)::int n FROM pg_tables WHERE schemaname='public'")).rows[0].n,0);
 const role=(await pool.query('SELECT rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user')).rows[0];assert.deepEqual(Object.values(role),[false,false,false,false]);
 const unadopted=process.env.PUBLIC_HANDOVER_SOURCE_UNADOPTED==='true';if(unadopted)assert.equal(origin,'legacy169');
 const f=unadopted?await(await import('./agent-public-unadopted-legacy-fixture.mjs')).seedUnadoptedLegacy169(pool):await setup(pool,origin),env={...f.env,NODE_ENV:'test',DATABASE_URL:url.href,OTP_HMAC_KEY:randomBytes(32).toString('hex'),API_HOST:'0.0.0.0',API_PORT:'3090',PRACTICE_ENABLED:'false',GUESS_BAIKE_AUTOMATION_ENABLED:'false',GAME_SHARE_SITE_ORIGIN:'https://fixture.invalid'};
 fs.writeFileSync('/result/source.private.json',JSON.stringify({origin,env,agent:f.agent,owner:f.owner,other:f.other,tokens:f.tokens,sourceInitialization:f.sourceInitialization??null},null,2)+'\n',{flag:'wx',mode:0o600});
 console.log(JSON.stringify({result:'PUBLIC_APPLICATION_HANDOVER_SOURCE_SEEDED',origin,ordinaryDatabaseRole:true,modelsInvoked:false,oldTasksRetried:false}));
}finally{await pool.end();await admin.end();}
