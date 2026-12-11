// Generation is an explicit isolated fixture task, never used by the verifier.
import fs from 'node:fs/promises';
import {admin,root,fixture,legacy,readonly} from './agent-common-contract-fixtures.mjs';
import {applyCommonSchema} from '../../apps/api/src/agent-common-schema.mjs';
import {discoverCommonCatalogScope,collectCommonCatalog} from '../../apps/api/src/agent-common-schema-catalog.mjs';
if(process.env.COMMON_CONTRACT_GENERATE!=='1')throw Error('EXPLICIT_FIXTURE_GENERATION_REQUIRED');
try{
 let baseScope,commonScope;const profiles={};
 profiles.base69=await fixture(async pool=>{await legacy(pool,69);return readonly(pool,async c=>{baseScope=await discoverCommonCatalogScope(c);return collectCommonCatalog(c,baseScope);});});
 profiles.stream90=await fixture(async pool=>{await applyCommonSchema({pool,root});return readonly(pool,async c=>{commonScope=await discoverCommonCatalogScope(c);return collectCommonCatalog(c,commonScope);});});
 profiles.legacy169=await fixture(async pool=>{await legacy(pool,169);return readonly(pool,c=>collectCommonCatalog(c,commonScope));});
 await fs.writeFile('/result/catalog.json',JSON.stringify({baseScope,commonScope,profiles},null,2)+'\n');
 console.log(JSON.stringify({result:'ISOLATED_COMMON_CATALOG_GENERATED',major:profiles.stream90.major,baseRelations:baseScope.relations.length,commonRelations:commonScope.relations.length,records:Object.fromEntries(Object.entries(profiles).map(([k,v])=>[k,Object.keys(v.records).length])),legacyDifferences:Object.keys(profiles.stream90.records).filter(k=>profiles.stream90.records[k]!==profiles.legacy169.records[k])}));
}finally{await admin.end();}
