// Generate references from known SQL, independently of the evolution provider.
import fs from 'node:fs/promises';
import {admin,root,fixture,legacy,readonly} from './agent-common-contract-fixtures.mjs';
import {parseCommonSql} from '../../apps/api/src/agent-common-schema.mjs';
import {applyVerifiedCommonSchema,adoptLegacyCommonSchema,loadCommonCatalogContract} from '../../apps/api/src/agent-common-schema-contract.mjs';
import {collectCommonCatalog} from '../../apps/api/src/agent-common-schema-catalog.mjs';
if(process.env.COMMON_CONTRACT_GENERATE!=='1')throw Error('EXPLICIT_FIXTURE_GENERATION_REQUIRED');
const base=await loadCommonCatalogContract(root),commonScope={...base.commonScope,relations:[...base.commonScope.relations,'schema_stream_transitions'].sort()},profiles={};
try{
 for(const origin of ['stream90','legacy169'])profiles[origin]=await fixture(async pool=>{
  if(origin==='stream90')await applyVerifiedCommonSchema({pool,root});else{await legacy(pool,169);await adoptLegacyCommonSchema({pool,root});}
  const states=[];for(const name of ['common-0091-schema-transitions','common-0092-schema-transition-index']){
   const sql=(await fs.readFile(root+'/apps/api/common-schema/units/'+name+'.sql','utf8')).replace(/\r\n?/g,'\n'),c=await pool.connect();
   try{await c.query('BEGIN');await c.query('SET LOCAL search_path=public');await c.query(parseCommonSql(sql).body);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
   states.push(await readonly(pool,c=>collectCommonCatalog(c,commonScope)));
  }return states;
 });
 await fs.writeFile('/result/evolution-catalog.json',JSON.stringify({commonScope,profiles},null,2)+'\n');
 console.log(JSON.stringify({result:'ISOLATED_COMMON_EVOLUTION_CATALOG_GENERATED',major:profiles.stream90[0].major,statesPerOrigin:2,records:profiles.stream90.map(s=>Object.keys(s.records).length)}));
}finally{await admin.end();}
