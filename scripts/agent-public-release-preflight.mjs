// Fixed publication preflight, not a general SQL endpoint or execution permit.
import {inspectPublicWorkWindow} from '../apps/api/src/agent-public-startup-window.mjs';
import {inspectCommonEvolution,loadCommonEvolution,commonEvolutionCatalogAt} from '../apps/api/src/agent-common-schema-evolution.mjs';
import {inspectVerifiedCommonSchema,loadCommonCatalogContract} from '../apps/api/src/agent-common-schema-contract.mjs';
import {catalogSha} from '../apps/api/src/agent-common-schema-catalog.mjs';
import {captureReleaseDataState,assertReleaseInitializationReady} from './agent-public-release-data-state.mjs';
import {digest} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
async function qqWork(pool){
 const c=await pool.connect();let transaction=false,destroy=false;
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');transaction=true;await c.query("SET LOCAL statement_timeout='5s'");
  const messages=(await c.query("SELECT count(*)::int n FROM mooyu_qq.messages WHERE status NOT IN ('delivered','failed')")).rows[0]?.n;
  const taskLinks=(await c.query('SELECT count(*)::int n FROM mooyu_qq.agent_links WHERE task_id IS NOT NULL AND NOT task_settled')).rows[0]?.n;
  if([messages,taskLinks].some(n=>!Number.isSafeInteger(n)||n<0))fail('PUBLIC_RELEASE_QQ_WINDOW_INVALID');
  await c.query('ROLLBACK');transaction=false;return {clear:messages===0&&taskLinks===0,counts:{messages,taskLinks},readOnly:true,oldTasksRetried:false};
 }catch(error){if(transaction)await c.query('ROLLBACK').catch(()=>{destroy=true;});if(error.code?.startsWith('PUBLIC_RELEASE_'))throw error;fail('PUBLIC_RELEASE_QQ_WINDOW_READ_FAILED');}finally{c.release(destroy);}
}
export async function inspectReleaseSchema({pool,root}){
 let state;try{state=await inspectCommonEvolution({pool,root});}catch(error){
  if(error.code!=='COMMON_EVOLUTION_ADOPTION_REQUIRED')throw error;
  const original=await inspectVerifiedCommonSchema({pool,root});if(original.profile!=='legacy169'||original.legacyObserved||original.executionReceipts!==0||original.observations!==0)fail('PUBLIC_RELEASE_GENUINE_LEGACY_SOURCE_REQUIRED');
  state={...original,origin:'legacy169',revision:0};
 }
 return {origin:state.origin,major:state.major,revision:state.revision,sourceSnapshotSha256:state.sourceSnapshotSha256,contractSha256:state.contractSha256,executionReceipts:state.executionReceipts,observations:state.observations,restoreBindings:state.restoreIdentity?.bindings??0};
}
export async function inspectPublicReleasePreflight({api,qq,Query,root,lookAheadSeconds=900}){
 if(!api?.pool||!qq?.pool||api.pool===qq.pool||api.database===qq.database||typeof root!=='string'||!Number.isSafeInteger(lookAheadSeconds)||lookAheadSeconds<60||lookAheadSeconds>3600)fail('PUBLIC_RELEASE_PREFLIGHT_SCOPE_REQUIRED');
 const data={api:await captureReleaseDataState({...api,role:'api',Query}),qq:await captureReleaseDataState({...qq,role:'qq',Query})};
 assertReleaseInitializationReady(data.api);assertReleaseInitializationReady(data.qq);
 const work={api:await inspectPublicWorkWindow({pool:api.pool,lookAheadSeconds}),qq:await qqWork(qq.pool)};
 const schema=await inspectReleaseSchema({pool:api.pool,root}),evolution=await loadCommonEvolution(root),base=await loadCommonCatalogContract(root),latest=evolution.releases.length;
 if(schema.revision>latest)fail('PUBLIC_RELEASE_SOURCE_NEWER_THAN_TARGET');const catalog=commonEvolutionCatalogAt(base,evolution,latest);
 const expectedSchema={...schema,revision:latest,executionReceipts:(schema.origin==='stream90'?90:0)+evolution.releases.reduce((n,r)=>n+r.units.length,0),observations:schema.origin==='legacy169'?Math.max(1,schema.observations):0,contractSha256:catalogSha({profile:schema.origin,scope:catalog.commonScope,records:catalog.variants['pg'+schema.major][schema.origin].records,major:schema.major})};
 const result={schemaVersion:'agent-public-release-preflight-v1',clear:work.api.clear&&work.qq.clear,data,work,schema,expectedSchema,unitIds:evolution.releases.slice(schema.revision).flatMap(r=>r.units.map(u=>u.unitId)),lookAheadSeconds,readOnly:true,crossDatabaseAtomic:false,sequenceSnapshotAtomic:false,writerBarrierRequired:true,servicesStopped:false,sourceWrites:false,permissionsModified:false,oldTasksRetried:false,executionAuthorized:false};
 result.bindingSha256=digest({data:{api:data.api.snapshotSha256,qq:data.qq.snapshotSha256},work,schema,expectedSchema,unitIds:result.unitIds,lookAheadSeconds});return result;
}
