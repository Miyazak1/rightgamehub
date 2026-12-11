// Actual metadata DDL in fresh source fixtures, independently of the future
// release-3 provider. These temporary databases are never operational state.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {admin,root,fixture,legacy,readonly,businessSnapshot} from './agent-common-contract-fixtures.mjs';
import {parseCommonSql} from '../../apps/api/src/agent-common-schema.mjs';
import {applyVerifiedCommonSchema,adoptLegacyCommonSchema,loadCommonCatalogContract} from '../../apps/api/src/agent-common-schema-contract.mjs';
import {applyCommonEvolution,loadCommonEvolution,commonEvolutionCatalogAt} from '../../apps/api/src/agent-common-schema-evolution.mjs';
import {collectCommonCatalog,canonical,catalogSha} from '../../apps/api/src/agent-common-schema-catalog.mjs';
test('generate the restore-binding metadata catalog from reviewed DDL without altering old references',{timeout:300000},async()=>{
 const base=await loadCommonCatalogContract(root),evolution=await loadCommonEvolution(root);assert(evolution.releases.length>=2);
 const oldCatalog=commonEvolutionCatalogAt(base,evolution,2),scope={...oldCatalog.commonScope,relations:[...oldCatalog.commonScope.relations,'schema_stream_restore_bindings'].sort()},sql=fs.readFileSync('/next-unit.sql','utf8').replace(/\r\n?/g,'\n'),parsed=parseCommonSql(sql);
 assert.deepEqual(parsed.tables,['schema_stream_restore_bindings']);const profiles={};let major;
 try{
  for(const origin of ['stream90','legacy169'])await fixture(async pool=>{
   if(origin==='stream90')await applyVerifiedCommonSchema({pool,root});else{await legacy(pool,169);await adoptLegacyCommonSchema({pool,root});}await applyCommonEvolution({pool,root,targetRelease:'common-release-0002'});
   const beforeRows=await businessSnapshot(pool),before=await readonly(pool,c=>collectCommonCatalog(c,oldCatalog.commonScope));major=before.major;
   assert.equal(canonical(before.records),canonical(oldCatalog.variants['pg'+major][origin].records));
   const c=await pool.connect();try{await c.query('BEGIN');await c.query('SET LOCAL search_path=public');await c.query(parsed.body);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
   const after=await readonly(pool,c=>collectCommonCatalog(c,scope)),afterRows=await businessSnapshot(pool);for(const [table,hash]of Object.entries(beforeRows))assert.equal(afterRows[table],hash);
   const remove=Object.keys(before.records).filter(k=>!Object.hasOwn(after.records,k)),put=Object.fromEntries(Object.entries(after.records).filter(([k,v])=>before.records[k]!==v));assert.deepEqual(remove,[]);assert(Object.keys(put).every(k=>k.endsWith(':schema_stream_restore_bindings')));
   profiles[origin]={remove,put};
  });
  const reference={schemaVersion:'common-restore-release-reference-v1',major,payloadSha256:catalogSha(sql),parentReleaseSha256:evolution.releases[1].releaseSha256,commonScope:scope,catalogChanges:profiles};
  fs.writeFileSync('/result/reference.json',JSON.stringify(reference,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({result:'PUBLIC_RESTORE_RELEASE_REFERENCE_GENERATED',major,origins:2,onlyNewRestoreBindingMetadata:true,oldBusinessRowsUnchanged:true,modelsInvoked:false,onlineTouched:false}));
 }finally{await admin.end();}
});
