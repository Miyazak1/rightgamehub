import {readFile} from 'node:fs/promises';
import {withTransaction} from './database.mjs';
import {inspectCommonSchema} from './agent-common-schema.mjs';
import {applyVerifiedCommonSchema,adoptLegacyCommonSchema} from './agent-common-schema-contract.mjs';
import {inspectCommonEvolution,applyCommonEvolution,loadCommonEvolution} from './agent-common-schema-evolution.mjs';
const pending=new Set(['COMMON_EVOLUTION_BASE_INCOMPLETE','COMMON_EVOLUTION_ADOPTION_REQUIRED']);
// A default application can inspect readiness; only an explicit migration command writes.
export function createPublicMigrationService({pool,root,blogSubmissions=false}){
 return Object.freeze({
  async status(){
   try{const state=await inspectCommonEvolution({pool,root}),latest=(await loadCommonEvolution(root)).releases.length;
    const submissionsReady=!blogSubmissions||(await pool.query("SELECT to_regclass('article_submissions.qq_submissions') IS NOT NULL AS ready")).rows[0].ready;
    return {ready:state.commonContractVerified&&state.revision===latest&&submissionsReady,...(blogSubmissions?{blogSubmissionsReady:submissionsReady}:{}),stream:'agent-common-v1',publicRevision:state.revision,origin:state.origin,legacyHistoryWritten:false};
   }catch(error){if(!pending.has(error.code))throw error;return {ready:false,stream:'agent-common-v1',reasonCode:error.code,legacyHistoryWritten:false};}
  },
  async apply(){
   try{await inspectCommonEvolution({pool,root});}
   catch(error){if(!pending.has(error.code))throw error;const state=await inspectCommonSchema({pool,root});
    if(state.profile==='legacy169')await adoptLegacyCommonSchema({pool,root});
    else if(state.profile==='empty'||state.profile==='main69')await applyVerifiedCommonSchema({pool,root});
    else throw error;
   }
   const result=await applyCommonEvolution({pool,root});
   if(!blogSubmissions)return result;
   const sql=await readFile(new URL('./blog-submissions.sql',import.meta.url),'utf8');
   await withTransaction(pool,async client=>{
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('blog-submissions-schema-v1',0))");
    await client.query(sql);
   });
   return {...result,blogSubmissionsReady:true};
  },
 });
}
