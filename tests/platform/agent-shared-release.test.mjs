import test from 'node:test';
import assert from 'node:assert/strict';
import {checkSharedMigrationCatalog} from '../../scripts/agent-public-historical-shared-entry-contracts.mjs';
import {entryOverlay,releaseCommands,assertSharedRelease} from "../../scripts/agent-shared-entry-release-plan.mjs";
test('shared migration accepts only exact reviewed 166/167/168 prefixes',()=>{
 const catalog=Array.from({length:168},(_,i)=>({version:String(i+1).padStart(4,'0'),name:i===166?'0167_agent_memory_lifecycle.sql':i===167?'0168_agent_shared_conversations.sql':'old.sql',checksum:'sum'+i}));
 const rows=catalog.map(m=>({version:m.version,checksum_sha256:m.checksum}));
 for(const size of[166,167,168])assert.deepEqual(checkSharedMigrationCatalog(catalog,rows.slice(0,size)),catalog.slice(size));
 for(const bad of[rows.slice(0,165),[...rows,rows[0]],rows.map((m,i)=>i===3?{...m,checksum_sha256:'changed'}:m),[rows[1],rows[0],...rows.slice(2)]])assert.throws(()=>checkSharedMigrationCatalog(catalog,bad));
 assert.throws(()=>checkSharedMigrationCatalog(catalog.slice(0,167),rows.slice(0,166)));
});
test('shared target and compatibility overlay preserve environment and close shared features on rollback',()=>{
 const image='sha256:'+'a'.repeat(64),retained={DATABASE_URL:'retained-fixture-reference',AGENT_SHARED_SESSIONS_ENABLED:'true'};
 const target=entryOverlay('api','api',image,'unified',retained).services.api.environment;
 assert.equal(target.DATABASE_URL,retained.DATABASE_URL);assert.equal(target.AGENT_SHARED_SESSIONS_ENABLED,'true');assert.equal(target.AGENT_CONVERSATION_SUMMARY_ENABLED,'true');
 const compat=entryOverlay('executor','executor',image,'guarded-compat',retained).services.executor.environment;
 assert.equal(compat.AGENT_SHARED_SESSIONS_ENABLED,'false');assert.equal(compat.AGENT_CONVERSATION_SUMMARY_ENABLED,'false');
 assert(Object.entries(compat).filter(([k])=>/PAPER/.test(k)).every(([,v])=>v==='false'));
 const roles=['api','executor','qq','web'].map(role=>({role,compose:{args:['compose','-f','/original/compose.json'],service:role}}));
 const commands=releaseCommands(roles,'/private/record','/tools/plan.mjs','/root/node');
 assert(commands.upgrade.includes('migrate-agent-shared-only.mjs'));assert(!commands.compatibility.includes('migrate-agent-shared-only.mjs'));
 for(const bad of['down','restart','napcat','database','desktop','retry','prune'])assert(!commands.upgrade.includes("'"+bad+"'"));
 assert(commands.upgrade.includes("'--no-deps' '--pull' 'never'"));assert(commands.compatibility.includes("'check-compat'"));
});
test('shared release requires real local evidence and unchanged production grant model',()=>{
 const manifest={entryAuthority:'existing-domain-entry-v1',automaticGrants:false,features:{sharedConversations:true,crossMemberQuotes:true},migrations:Array(168),acceptance:{sharedLive:{result:'AGENT_SHARED_CONVERSATIONS_REAL_LOCAL_ACCEPTED'},crossMemberQuotes:{result:'AGENT_CROSS_MEMBER_QUOTES_AND_STABILITY_LOCAL_ACCEPTED',requiredVersion:1},productionPermissions:{result:'AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED',existingGrantCount:9,tools:8,automaticGrants:false}}};
 assert.doesNotThrow(()=>assertSharedRelease(manifest));
 for(const bad of[{...manifest,features:{}},{...manifest,migrations:Array(167)},{...manifest,automaticGrants:true},{...manifest,acceptance:{...manifest.acceptance,sharedLive:{}}}])assert.throws(()=>assertSharedRelease(bad));
});

test('r2 target enables cross-member native quotes only with context; compatibility explicitly disables them',()=>{
 const image='sha256:'+'a'.repeat(64);assert.deepEqual(entryOverlay('qq','qq',image,'unified').services.qq.environment,{QQ_AGENT_CONTEXT_ENABLED:'true',QQ_AGENT_SHARED_QUOTES_ENABLED:'true',QQ_AGENT_BANTER_ENABLED:'false'});
 const compat=entryOverlay('qq','qq',image,'guarded-compat',{QQ_AGENT_SHARED_QUOTES_ENABLED:'true',KEEP_VALUE:'retained'}).services.qq.environment;assert.equal(compat.QQ_AGENT_CONTEXT_ENABLED,'true');assert.equal(compat.QQ_AGENT_SHARED_QUOTES_ENABLED,'false');assert.equal(compat.KEEP_VALUE,'retained');
});

test('169 catalog and disabled D5 candidate reject gaps, altered prefix and accidental feature enablement',()=>{
 const catalog=Array.from({length:169},(_,i)=>({version:String(i+1).padStart(4,'0'),name:i===166?'0167_agent_memory_lifecycle.sql':i===167?'0168_agent_shared_conversations.sql':i===168?'0169_agent_session_modes.sql':'old.sql',checksum:'sum'+i})),rows=catalog.map(m=>({version:m.version,checksum_sha256:m.checksum}));
 for(const n of[166,167,168,169])assert.deepEqual(checkSharedMigrationCatalog(catalog,rows.slice(0,n)),catalog.slice(n));
 assert.throws(()=>checkSharedMigrationCatalog(catalog,[...rows,rows[0]]));assert.throws(()=>checkSharedMigrationCatalog(catalog,rows.map((x,i)=>i===168?{...x,checksum_sha256:'changed'}:x)));
 const m={entryAuthority:'existing-domain-entry-v1',automaticGrants:false,migrations:Array(169),features:{sharedConversations:true,crossMemberQuotes:true,banterPackaged:true,banterDefaultEnabled:false},acceptance:{sharedLive:{result:'AGENT_SHARED_CONVERSATIONS_REAL_LOCAL_ACCEPTED'},crossMemberQuotes:{result:'AGENT_CROSS_MEMBER_QUOTES_AND_STABILITY_LOCAL_ACCEPTED',requiredVersion:1},productionPermissions:{result:'AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED',existingGrantCount:9,tools:8,automaticGrants:false},banter:{result:'D5_LOCAL_SINGLE_MEMBER_ACCEPTED',realMultiMemberTested:false},fullApp:{result:'FULL_APP_REAL_API_MANAGEMENT_ACCEPTED'}}};
 assert.doesNotThrow(()=>assertSharedRelease(m));assert.throws(()=>assertSharedRelease({...m,features:{...m.features,banterDefaultEnabled:true}}));
 for(const mode of['unified','guarded-compat']){assert.equal(entryOverlay('api','api','sha256:'+'a'.repeat(64),mode,{AGENT_BANTER_ENABLED:'true'}).services.api.environment.AGENT_BANTER_ENABLED,'false');assert.equal(entryOverlay('qq','qq','sha256:'+'a'.repeat(64),mode,{QQ_AGENT_BANTER_ENABLED:'true'}).services.qq.environment.QQ_AGENT_BANTER_ENABLED,'false');}
});
test('r2 refuses an old package or an unverified shared-quote executor version',()=>{
 const m={entryAuthority:'existing-domain-entry-v1',automaticGrants:false,features:{sharedConversations:true,crossMemberQuotes:true},migrations:Array(168),acceptance:{sharedLive:{result:'AGENT_SHARED_CONVERSATIONS_REAL_LOCAL_ACCEPTED'},crossMemberQuotes:{result:'AGENT_CROSS_MEMBER_QUOTES_AND_STABILITY_LOCAL_ACCEPTED',requiredVersion:1},productionPermissions:{result:'AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED',existingGrantCount:9,tools:8,automaticGrants:false}}};
 for(const version of[undefined,0,2])assert.throws(()=>assertSharedRelease({...m,acceptance:{...m.acceptance,crossMemberQuotes:{...m.acceptance.crossMemberQuotes,requiredVersion:version}}}),/ENTRY_SHARED_QUOTE_RELEASE_PROOF_REQUIRED/);assert.throws(()=>assertSharedRelease({...m,features:{sharedConversations:true}}),/ENTRY_SHARED_QUOTE_RELEASE_PROOF_REQUIRED/);
});
