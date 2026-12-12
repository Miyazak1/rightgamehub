import test from 'node:test';import assert from 'node:assert/strict';
import{assessEntryOutbox,ENTRY_OUTBOX_SQL}from'../../scripts/agent-production-entry-window.mjs';
import{checkMemoryMigrationCatalog}from'../../scripts/agent-public-historical-production-entry-contracts.mjs';
import{entryOverlay,releaseCommands,assertEntryPermissionCompatibility}from"../../scripts/agent-production-entry-release-plan.mjs";

test('full v4 release requires accepted nine-grant compatibility rather than eight new grants',()=>{
 const manifest={entryAuthority:'existing-domain-entry-v1',automaticGrants:false,acceptance:{productionPermissions:{result:'AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED',existingGrantCount:9,tools:8,automaticGrants:false}}};
 assert.doesNotThrow(()=>assertEntryPermissionCompatibility(manifest));
 for(const bad of [{},{...manifest,automaticGrants:true},{...manifest,entryAuthority:'unreviewed'}, {...manifest,acceptance:{productionPermissions:{...manifest.acceptance.productionPermissions,existingGrantCount:8}}}])assert.throws(()=>assertEntryPermissionCompatibility(bad),/ENTRY_PERMISSION_COMPATIBILITY_PROOF_REQUIRED/);
});
test('review commands address only four named roles and compatibility rollback retains governance',()=>{
 const image='sha256:'+'a'.repeat(64),roles=['api','executor','qq','web'].map(role=>({role,compose:{args:['compose','-f','/original/compose.json'],service:role}}));
 assert.equal(entryOverlay('api','api',image,'guarded-compat').services.api.environment.AGENT_UNIFIED_ARCHITECTURE_MODE,'guarded-compat');
 assert.deepEqual(entryOverlay('qq','qq',image,'unified').services.qq.environment,{QQ_AGENT_CONTEXT_ENABLED:'true'});
 assert.equal(entryOverlay('qq','qq',image,'unified',{QQ_NAPCAT_TOKEN:'retained-fixture-only'}).services.qq.environment.QQ_NAPCAT_TOKEN,'retained-fixture-only');
 assert.throws(()=>entryOverlay('gateway','gateway',image,'unified'));
 const commands=releaseCommands(roles,'/private/release record','/tools/plan.mjs','/root/node');
 assert(commands.upgrade.includes('migrate-agent-memory-only.mjs'));assert(commands.upgrade.includes("'--no-deps' '--pull' 'never'"));
 assert(commands.compatibility.includes("'check-compat'"));assert(!commands.compatibility.includes('migrate-agent-memory-only.mjs'));
 for(const forbidden of['restart','down','database','napcat','desktop','retry','--force-recreate'])assert(!commands.upgrade.includes("'"+forbidden+"'"));
});
test('release never treats ambiguous or partially dispatched events as retained history',()=>{
 assert.deepEqual(assessEntryOutbox({total:69,retained:69}),{total:69,retained:69,blocking:0,eventsModified:false});
 assert.equal(assessEntryOutbox({total:70,retained:69}).blocking,1);
 for(const x of[null,{total:-1,retained:0},{total:1,retained:2},{total:1.5,retained:0}])assert.throws(()=>assessEntryOutbox(x));
 for(const required of['o.attempts=0','s.finished_at IS NOT NULL','r.finished_at IS NOT NULL','s.leased_by IS NULL','o.delivered_at IS NULL'])assert(ENTRY_OUTBOX_SQL.includes(required));
});
test('memory-only migration refuses missing old migrations, altered checksums and future schema versions',()=>{
 const catalog=Array.from({length:167},(_,i)=>({version:String(i+1).padStart(4,'0'),name:i===166?'0167_agent_memory_lifecycle.sql':'old.sql',checksum:'sum'+i}));
 const rows=catalog.map(x=>({version:x.version,checksum_sha256:x.checksum}));
 assert.equal(checkMemoryMigrationCatalog(catalog,rows.slice(0,166)),false);assert.equal(checkMemoryMigrationCatalog(catalog,rows),true);
 for(const bad of[rows.slice(0,165),[...rows,{version:'0168',checksum_sha256:'future'}],rows.map((x,i)=>i===4?{...x,checksum_sha256:'changed'}:x)])assert.throws(()=>checkMemoryMigrationCatalog(catalog,bad));
});
