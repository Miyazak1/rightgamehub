// Explicit provider for reviewed, immutable public schema releases. No pool/CLI.
import fs from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {loadCommonSchemaBundle,parseCommonSql,withCommonSchemaLock,readCommonLegacyRows,classifyCommonLegacy,commonLedgerExists,assertCommonLedger} from './agent-common-schema.mjs';
import {loadCommonCatalogContract,COMMON_CATALOG_CONTRACT_SHA256,collectCommonEvidence,readCommonObservationAnchors} from './agent-common-schema-contract.mjs';
import {canonical,catalogSha} from './agent-common-schema-catalog.mjs';
import {validateCommonRestoreBindings,commonLineagePrefixSha} from './agent-common-restore-identity.mjs';
export const COMMON_EVOLUTION_INDEX_SHA256='9095fd7ce48d331b76f2a9a9a2abc71a718484abd8eca38bc813a7c983b1bc6c';
const stream='agent-common-v1',fail=code=>{throw Object.assign(Error(code),{code});};
export function validateEvolutionIndex(index){
 if(index.schemaVersion!=='agent-common-evolution-index-v1'||!Array.isArray(index.releases)||!index.releases.length||index.releases.length>32)fail('COMMON_EVOLUTION_INDEX_INVALID');
 let ordinal=91,parent=catalogSha({unitManifestSha256:index.baseUnitManifestSha256,catalogContractSha256:index.baseCatalogContractSha256});const ids=new Set();
 return index.releases.map((release,i)=>{
  if(release.revision!==i+1||release.id!=='common-release-'+String(i+1).padStart(4,'0')||release.parentReleaseSha256!==parent||!Array.isArray(release.units)||!release.units.length||release.units.length>32)fail('COMMON_EVOLUTION_CHAIN_INVALID');
  for(const u of release.units){if(u.ordinal!==ordinal++||ids.has(u.unitId)||!/^common-\d{4}-[a-z0-9-]+$/.test(u.unitId)||!u.unitId.startsWith('common-'+String(u.ordinal).padStart(4,'0')+'-')||u.sourceVersion!=='common-'+String(u.ordinal).padStart(4,'0')||u.path!=='apps/api/common-schema/units/'+u.unitId+'.sql'||!/^([a-f0-9]{64})$/.test(u.payloadSha256))fail('COMMON_EVOLUTION_UNIT_INVALID');ids.add(u.unitId);}
  const digest=catalogSha(release);parent=digest;return {...release,releaseSha256:digest};
 });
}
export async function loadCommonEvolution(root){
 root=await fs.realpath(root);const read=async relative=>{const file=await fs.realpath(path.join(root,relative));if(!file.startsWith(root+path.sep)||(await fs.lstat(path.join(root,relative))).isSymbolicLink())fail('COMMON_EVOLUTION_PATH_ESCAPE');return(await fs.readFile(file,'utf8')).replace(/\r\n?/g,'\n');};
 const raw=await read('apps/api/common-schema/evolution-index.json');if(catalogSha(raw)!==COMMON_EVOLUTION_INDEX_SHA256)fail('COMMON_EVOLUTION_INDEX_CHANGED');
 const index=JSON.parse(raw),releases=validateEvolutionIndex(index);
 for(const r of releases)for(const u of r.units){const sql=await read(u.path);if(catalogSha(sql)!==u.payloadSha256)fail('COMMON_EVOLUTION_PAYLOAD_CHANGED');Object.assign(u,parseCommonSql(sql));}
 return {index,releases};
}
function argumentsOnly(args,write){const allowed=write?['pool','root','targetRelease']:['pool','root'];if(!args||Object.keys(args).some(k=>!allowed.includes(k))||typeof args.root!=='string'||typeof args.pool?.connect!=='function'||('targetRelease' in args&&typeof args.targetRelease!=='string'))fail('COMMON_EVOLUTION_ARGUMENTS_INVALID');}
async function input(args,write){
 argumentsOnly(args,write);const bundle=await loadCommonSchemaBundle(args.root),base=await loadCommonCatalogContract(args.root),evolution=await loadCommonEvolution(args.root);
 if(evolution.index.baseUnitManifestSha256!==bundle.manifestSha256||evolution.index.baseCatalogContractSha256!==COMMON_CATALOG_CONTRACT_SHA256)fail('COMMON_EVOLUTION_BASE_BINDING_INVALID');
 const target=args.targetRelease===undefined?evolution.releases.length:evolution.releases.findIndex(r=>r.id===args.targetRelease)+1;if(!target)fail('COMMON_EVOLUTION_TARGET_UNKNOWN');return {bundle,base,evolution,target};
}
export function commonEvolutionCatalogAt(base,evolution,head){
 const state=structuredClone(base);if(!Number.isInteger(head)||head<0||head>evolution.releases.length)fail('COMMON_EVOLUTION_HEAD_INVALID');
 for(const r of evolution.releases.slice(0,head)){
  state.commonScope=structuredClone(r.commonScope);
  for(const major of ['pg16','pg17'])for(const origin of ['stream90','legacy169']){
   const patch=r.catalogChanges?.[major]?.[origin];if(!patch||!Array.isArray(patch.remove)||!patch.put)fail('COMMON_EVOLUTION_CATALOG_INVALID');
   const records=state.variants[major][origin].records;for(const key of patch.remove){if(!Object.hasOwn(records,key))fail('COMMON_EVOLUTION_CATALOG_INVALID');delete records[key];}for(const [key,value]of Object.entries(patch.put)){if(!/^[a-f0-9]{64}$/.test(value))fail('COMMON_EVOLUTION_CATALOG_INVALID');records[key]=value;}
  }
 }
 return state;
}
function receiptRows(rows,origin,bundle,evolution){
 if(rows.some(r=>r.stream_id!==stream))fail('COMMON_EVOLUTION_RECEIPTS_INVALID');
 const base=rows.filter(r=>r.ordinal<=90),tail=rows.filter(r=>r.ordinal>90);if(base.length!==(origin==='stream90'?90:0))fail('COMMON_EVOLUTION_BASE_RECEIPTS_INVALID');
 const batches=new Set();for(const [i,r]of base.entries()){const u=bundle.units[i];if(r.ordinal!==i+1||r.unit_id!==u.unitId||r.source_version!==u.sourceVersion||r.payload_sha256!==u.payloadSha256||r.manifest_sha256!==bundle.manifestSha256||!Number.isFinite(new Date(r.applied_at).getTime()))fail('COMMON_EVOLUTION_BASE_RECEIPTS_INVALID');batches.add(r.batch_id);}
 if(base.length&&batches.size!==1)fail('COMMON_EVOLUTION_BASE_RECEIPTS_INVALID');let offset=0,head=0;const releaseBatches=[];
 for(const r of evolution.releases){if(offset===tail.length)break;if(tail.length-offset<r.units.length)fail('COMMON_EVOLUTION_PARTIAL_RELEASE');const part=tail.slice(offset,offset+r.units.length),batch=part[0].batch_id;if(batches.has(batch))fail('COMMON_EVOLUTION_RECEIPTS_INVALID');batches.add(batch);
  for(const [i,row]of part.entries()){const u=r.units[i];if(row.ordinal!==u.ordinal||row.unit_id!==u.unitId||row.source_version!==u.sourceVersion||row.payload_sha256!==u.payloadSha256||row.manifest_sha256!==r.releaseSha256||row.batch_id!==batch||!Number.isFinite(new Date(row.applied_at).getTime()))fail('COMMON_EVOLUTION_RECEIPTS_INVALID');}offset+=part.length;head++;releaseBatches.push(batch);
 }
 if(offset!==tail.length)fail('COMMON_EVOLUTION_RECEIPTS_INVALID');return {head,releaseBatches,baseCount:base.length};
}
const contractHash=(catalog,origin,major)=>catalogSha({profile:origin,scope:catalog.commonScope,records:catalog.variants['pg'+major][origin].records,major});
async function inspectTx(c,loaded,recoverySourceSnapshot=null){
 const {bundle,base,evolution}=loaded,history=await readCommonLegacyRows(c),legacy=classifyCommonLegacy(history,bundle.manifest),origin=legacy==='main69'?'stream90':legacy==='legacy169'?'legacy169':null;
 if(!origin)fail('COMMON_EVOLUTION_BASE_INCOMPLETE');if(!await commonLedgerExists(c))fail(origin==='legacy169'?'COMMON_EVOLUTION_ADOPTION_REQUIRED':'COMMON_EVOLUTION_BASE_INCOMPLETE');await assertCommonLedger(c);
 const rows=(await c.query('SELECT * FROM public.schema_stream_executions ORDER BY ordinal')).rows,state=receiptRows(rows,origin,bundle,evolution),catalog=commonEvolutionCatalogAt(base,evolution,state.head);
 const present=(await c.query("SELECT to_regclass('public.schema_stream_transitions') IS NOT NULL AS present")).rows[0].present;if(state.head===0&&present)fail('COMMON_EVOLUTION_OBJECT_COLLISION');if(state.head>0&&!present)fail('COMMON_EVOLUTION_TRANSITIONS_MISSING');
 const proof=await collectCommonEvidence(c,bundle,catalog,origin,history);let observations=[];
 const transitionRows=state.head?(await c.query('SELECT * FROM public.schema_stream_transitions ORDER BY revision LIMIT 33')).rows:[];
 const observationRows=origin==='legacy169'?(await c.query('SELECT * FROM public.schema_stream_observations ORDER BY checked_at,id LIMIT 1025')).rows:[];
 const bindingsPresent=(await c.query("SELECT to_regclass('public.schema_stream_restore_bindings') IS NOT NULL AS present")).rows[0].present;
 if(state.head<3&&bindingsPresent)fail('COMMON_RESTORE_BINDINGS_OBJECT_COLLISION');if(state.head>=3&&!bindingsPresent)fail('COMMON_RESTORE_BINDINGS_MISSING');
 const bindings=bindingsPresent?(await c.query('SELECT * FROM public.schema_stream_restore_bindings ORDER BY binding_ordinal LIMIT 257')).rows:[];
 const restoreIdentity=validateCommonRestoreBindings({bindings,executions:rows,observations:observationRows,transitions:transitionRows,origin,revision:state.head,
  currentSnapshotSha256:recoverySourceSnapshot??proof.sourceSnapshotSha256,legacyHistorySha256:catalogSha(history),releaseAt:revision=>evolution.releases[revision-1],
  contractAt:revision=>contractHash(commonEvolutionCatalogAt(base,evolution,revision),origin,proof.major),checkedAt:proof.checkedAt});
 if(origin==='legacy169'){observations=await readCommonObservationAnchors(c,{...proof,contractSha256:contractHash(base,origin,proof.major)},rows.length,restoreIdentity);if(!observations.length)fail('COMMON_EVOLUTION_ADOPTION_REQUIRED');}
 else if((await c.query('SELECT count(*)::int n FROM public.schema_stream_observations')).rows[0].n!==0)fail('COMMON_EVOLUTION_OBSERVATIONS_INVALID');
 if(state.head){const transitions=transitionRows;if(transitions.length!==state.head)fail('COMMON_EVOLUTION_TRANSITIONS_INVALID');
  for(const [i,t]of transitions.entries()){const r=evolution.releases[i],before=commonEvolutionCatalogAt(base,evolution,i),after=commonEvolutionCatalogAt(base,evolution,i+1);
   if(t.stream_id!==stream||t.revision!==i+1||t.release_sha256!==r.releaseSha256||t.parent_release_sha256!==r.parentReleaseSha256||t.first_ordinal!==r.units[0].ordinal||t.last_ordinal!==r.units.at(-1).ordinal||t.batch_id!==state.releaseBatches[i]||t.origin_kind!==origin||!restoreIdentity.allows(t.source_snapshot_sha256)||t.before_contract_sha256!==contractHash(before,origin,proof.major)||t.after_contract_sha256!==contractHash(after,origin,proof.major)||(origin==='legacy169'?!observations.some(o=>o.id===t.observation_id):t.observation_id!==null)||!Number.isFinite(new Date(t.recorded_at).getTime())||new Date(t.recorded_at).getTime()>Date.parse(proof.checkedAt)+1000)fail('COMMON_EVOLUTION_TRANSITIONS_INVALID');
  }
 }
 return {...proof,origin,revision:state.head,executionReceipts:rows.length,baseExecutionReceipts:state.baseCount,upgradeExecutionReceipts:rows.length-state.baseCount,observations:observations.length,observationId:observations.at(-1)?.id??null,
  restoreIdentity:{version:restoreIdentity.version,bindings:restoreIdentity.count,headSha256:restoreIdentity.headSha256}};
}
async function settings(c){await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');await c.query("SET LOCAL statement_timeout='10s'");await c.query('SET LOCAL search_path=pg_catalog,public');}
// One implementation writes actual unit receipts and transitions. Recovery may
// defer final identity validation until its binding is inserted in the same
// transaction; ordinary upgrades always validate after each release.
async function recordRelease(c,loaded,state,release){
 const batch=randomUUID(),applied=[];await c.query('SET LOCAL search_path=public');
 for(const u of release.units){for(const table of u.tables)if((await c.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+table])).rows[0].present)fail('COMMON_EVOLUTION_OBJECT_COLLISION');await c.query(u.body);await c.query('INSERT INTO public.schema_stream_executions(stream_id,unit_id,ordinal,source_version,payload_sha256,manifest_sha256,batch_id,applied_at)VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp())',[stream,u.unitId,u.ordinal,u.sourceVersion,u.payloadSha256,release.releaseSha256,batch]);applied.push(u.unitId);}
 const history=await readCommonLegacyRows(c),catalog=commonEvolutionCatalogAt(loaded.base,loaded.evolution,release.revision),after=await collectCommonEvidence(c,loaded.bundle,catalog,state.origin,history);
 await c.query('INSERT INTO public.schema_stream_transitions(id,stream_id,revision,release_sha256,parent_release_sha256,first_ordinal,last_ordinal,batch_id,origin_kind,source_snapshot_sha256,before_contract_sha256,after_contract_sha256,observation_id,recorded_at)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,clock_timestamp())',[randomUUID(),stream,release.revision,release.releaseSha256,release.parentReleaseSha256,release.units[0].ordinal,release.units.at(-1).ordinal,batch,state.origin,after.sourceSnapshotSha256,state.contractSha256,after.contractSha256,state.observationId]);
 return {...after,origin:state.origin,revision:release.revision,observationId:state.observationId,applied};
}
export async function inspectCommonEvolution(args){const loaded=await input(args,false);return withCommonSchemaLock(args.pool,true,async c=>{await settings(c);return inspectTx(c,loaded);});}
export async function applyCommonEvolution(args){
 const loaded=await input(args,true);return withCommonSchemaLock(args.pool,false,async c=>{
  await settings(c);let state=await inspectTx(c,loaded);if(loaded.target<state.revision)fail('COMMON_EVOLUTION_DOWNGRADE_DENIED');const applied=[];
  for(const release of loaded.evolution.releases.slice(state.revision,loaded.target)){
   const written=await recordRelease(c,loaded,state,release);applied.push(...written.applied);
   state=await inspectTx(c,loaded);
  }
  return {...state,applied,legacyHistoryWritten:false,oldTasksRetried:false,readyToMerge:false,readyToDeploy:false};
 });
}
async function lineageFrame(c){
 const present=(await c.query("SELECT to_regclass('public.schema_stream_transitions') IS NOT NULL AS transitions,to_regclass('public.schema_stream_restore_bindings') IS NOT NULL AS bindings")).rows[0];
 const result={executions:(await c.query('SELECT * FROM public.schema_stream_executions ORDER BY ordinal LIMIT 1115')).rows,
  observations:(await c.query('SELECT * FROM public.schema_stream_observations ORDER BY checked_at,id LIMIT 1025')).rows,
  transitions:present.transitions?(await c.query('SELECT * FROM public.schema_stream_transitions ORDER BY revision LIMIT 33')).rows:[],
  bindings:present.bindings?(await c.query('SELECT * FROM public.schema_stream_restore_bindings ORDER BY binding_ordinal LIMIT 257')).rows:[]};
 if(result.executions.length>1114||result.observations.length>1024||result.transitions.length>32||result.bindings.length>256)fail('COMMON_RESTORE_LINEAGE_LIMIT');return result;
}
const framePrefix=frame=>Object.fromEntries(Object.entries(frame).map(([key,rows])=>[key,rows.length]));
export async function captureCommonRestoreSource(args){
 const loaded=await input(args,false);return withCommonSchemaLock(args.pool,true,async c=>{
  await settings(c);const state=await inspectTx(c,loaded),history=await readCommonLegacyRows(c),frame=await lineageFrame(c),prefix=framePrefix(frame);
  return {schemaVersion:'common-restore-source-v1',origin:state.origin,revision:state.revision,sourceSnapshotSha256:state.sourceSnapshotSha256,sourceContractSha256:state.contractSha256,
   legacyHistorySha256:catalogSha(history),lineagePrefix:prefix,lineageSha256:commonLineagePrefixSha(frame,prefix)};
 });
}
// Maintenance-only export, deliberately absent from the model/tool registry.
// The host controller must first verify the exact archive and complete logical
// restore comparison on its new isolated target. Public startup never calls it.
export async function restoreCommonEvolutionIdentity(args){
 if(!args||Object.keys(args).sort().join(',')!=='archiveSha256,pool,root,source'||typeof args.pool?.connect!=='function'||typeof args.root!=='string'||!/^([a-f0-9]{64})$/.test(args.archiveSha256??''))fail('COMMON_RESTORE_ARGUMENTS_INVALID');
 const source=structuredClone(args.source),archiveSha256=args.archiveSha256,keys=['schemaVersion','origin','revision','sourceSnapshotSha256','sourceContractSha256','legacyHistorySha256','lineagePrefix','lineageSha256'];
 if(!source||Object.keys(source).sort().join(',')!==keys.sort().join(',')||source.schemaVersion!=='common-restore-source-v1'||!['stream90','legacy169'].includes(source.origin)||!Number.isSafeInteger(source.revision)||source.revision<0||source.revision>32||
  ![source.sourceSnapshotSha256,source.sourceContractSha256,source.legacyHistorySha256,source.lineageSha256].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))fail('COMMON_RESTORE_SOURCE_INVALID');
 const loaded=await input({pool:args.pool,root:args.root},false);
 return withCommonSchemaLock(args.pool,false,async c=>{
  await settings(c);await assertCommonLedger(c);const beforeFrame=await lineageFrame(c),prefix=framePrefix(beforeFrame),history=await readCommonLegacyRows(c);
  if(canonical(prefix)!==canonical(source.lineagePrefix)||commonLineagePrefixSha(beforeFrame,prefix)!==source.lineageSha256||catalogSha(history)!==source.legacyHistorySha256)fail('COMMON_RESTORE_SOURCE_LINEAGE_MISMATCH');
  if(!beforeFrame.transitions.length&&!beforeFrame.observations.length)fail('COMMON_RESTORE_BINDING_UNNECESSARY');
  // Only this explicit path validates the retained ledger against its recorded
  // source identity, after the complete source-prefix hash has been checked.
  let state=await inspectTx(c,loaded,source.sourceSnapshotSha256);
  if(state.origin!==source.origin||state.revision!==source.revision||state.contractSha256!==source.sourceContractSha256)fail('COMMON_RESTORE_SOURCE_CONTRACT_MISMATCH');
  if(state.sourceSnapshotSha256===source.sourceSnapshotSha256)fail('COMMON_RESTORE_DIFFERENT_IDENTITY_REQUIRED');
  const applied=[];for(const release of loaded.evolution.releases.slice(state.revision,loaded.target)){const written=await recordRelease(c,loaded,state,release);applied.push(...written.applied);state=written;}
  if(state.revision<3)fail('COMMON_RESTORE_METADATA_RELEASE_REQUIRED');
  const unchanged=await lineageFrame(c);if(commonLineagePrefixSha(unchanged,prefix)!==source.lineageSha256)fail('COMMON_RESTORE_OLD_LINEAGE_CHANGED');
  const id=randomUUID(),ordinal=beforeFrame.bindings.length+1,parent=beforeFrame.bindings.length?catalogSha(beforeFrame.bindings.at(-1)):'0'.repeat(64),release=loaded.evolution.releases[state.revision-1];
  await c.query(`INSERT INTO public.schema_stream_restore_bindings(id,stream_id,binding_ordinal,origin_kind,source_snapshot_sha256,target_snapshot_sha256,source_revision,target_revision,source_contract_sha256,target_contract_sha256,release_sha256,legacy_history_sha256,archive_sha256,lineage_prefix,lineage_sha256,parent_binding_sha256,recorded_at)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,clock_timestamp())`,[id,stream,ordinal,source.origin,source.sourceSnapshotSha256,state.sourceSnapshotSha256,source.revision,state.revision,source.sourceContractSha256,state.contractSha256,release.releaseSha256,source.legacyHistorySha256,archiveSha256,source.lineagePrefix,source.lineageSha256,parent]);
  const verified=await inspectTx(c,loaded);return {...verified,restoreBindingId:id,applied,oldLineageRowsUnchanged:true,legacyHistoryWritten:false,oldTasksRetried:false,automaticRetry:false,readyToMerge:false,readyToDeploy:false};
 });
}
