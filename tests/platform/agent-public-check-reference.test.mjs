// Reference generation from actual PostgreSQL. Every raw group must match the
// original signed catalog; no comparison normalization is applied here.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {admin,root,fixture,legacy} from './agent-common-contract-fixtures.mjs';
import {applyVerifiedCommonSchema,loadCommonCatalogContract} from '../../apps/api/src/agent-common-schema-contract.mjs';
import {canonical,catalogSha} from '../../apps/api/src/agent-common-schema-catalog.mjs';
test('generate narrowly scoped original constraint references without changing the signed contract',{timeout:300000},async()=>{
 const tables=['multiplayer_game_modes','multiplayer_rule_submissions'],contract=await loadCommonCatalogContract(root),variants={};let major;
 try{
  for(const profile of ['base69','stream90','legacy169'])await fixture(async pool=>{
   if(profile==='stream90')await applyVerifiedCommonSchema({pool,root});else await legacy(pool,profile==='base69'?69:169);
   const c=await pool.connect();let rows;
   try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await c.query('SET LOCAL search_path=pg_catalog,public');
    major=(await c.query("SELECT current_setting('server_version_num')::int/10000 major")).rows[0].major;
    rows=(await c.query(`SELECT r.relname AS table_name,c.conname,c.contype,c.condeferrable,c.condeferred,c.convalidated,c.connoinherit,pg_get_constraintdef(c.oid,false) AS definition
     FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='public' AND r.relname=ANY($1::text[])`,[tables])).rows;
    await c.query('ROLLBACK');
   }finally{c.release();}
   const groups={};
   for(const table of tables){const values=rows.filter(r=>r.table_name===table).map(({table_name,...r})=>r).sort((a,b)=>canonical(a).localeCompare(canonical(b),'en')),key='constraints:'+table,expected=contract.variants['pg'+major][profile].records[key];
    assert(values.length>0);assert.equal(catalogSha(values),expected);groups[key]={originalSha256:expected,rows:values};}
   variants[profile]=groups;
  });
  const reference={schemaVersion:'common-named-check-reference-v1',originalContractSha256:'f6f16160d63b221ee3dbdb142845f2c78568dc1b51f8dfed9f4adf93329afcc2',major,tables,variants};
  fs.writeFileSync('/result/reference.json',JSON.stringify(reference,null,2)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({result:'PUBLIC_ORIGINAL_CHECK_REFERENCE_GENERATED',major,profiles:3,groups:6,rawGroupsMatchOriginalSignedContract:true,modelsInvoked:false,onlineTouched:false}));
 }finally{await admin.end();}
});
