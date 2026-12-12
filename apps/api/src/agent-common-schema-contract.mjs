// Explicit local component; no environment connection, application wiring or CLI.
import fs from 'node:fs/promises';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {loadCommonSchemaBundle,withCommonSchemaLock,readCommonLegacyRows,classifyCommonLegacy,commonLedgerExists,assertCommonLedger,commonLedgerDDL,readCommonExecutions,applyCommonSchemaTransaction} from './agent-common-schema.mjs';
import {CATALOG_COLLECTOR_VERSION,canonical,catalogSha,collectCommonCatalog} from './agent-common-schema-catalog.mjs';
import {validateCommonCheckReference,compareCommonConstraintGroup,COMMON_CHECK_COMPARISON_VERSION} from './agent-common-check-equivalence.mjs';
export const COMMON_CATALOG_CONTRACT_SHA256='f6f16160d63b221ee3dbdb142845f2c78568dc1b51f8dfed9f4adf93329afcc2';
export const COMMON_CHECK_REFERENCE_SHA256='fe2f9dea88a66d06fc06120aa7fc7c6f4b7cc232fec3f4bc95afc99f6038790c';
const stream='agent-common-v1',freshMs=5*60*1000;
function fail(code,detail=''){throw Object.assign(Error(code+(detail?':'+detail:'')),{code});}
function argumentsOnly(args){if(!args||Object.keys(args).sort().join(',')!=='pool,root'||typeof args.root!=='string'||typeof args.pool?.connect!=='function')fail('COMMON_EXPLICIT_POOL_AND_ROOT_ONLY');}
export async function loadCommonCatalogContract(root){
 root=await fs.realpath(root);const file=await fs.realpath(path.join(root,'apps/api/common-schema/catalog-contract.json'));
 if(!file.startsWith(root+path.sep)||(await fs.lstat(path.join(root,'apps/api/common-schema/catalog-contract.json'))).isSymbolicLink())fail('COMMON_CONTRACT_PATH_ESCAPE');
 const text=(await fs.readFile(file,'utf8')).replace(/\r\n?/g,'\n');if(catalogSha(text)!==COMMON_CATALOG_CONTRACT_SHA256)fail('COMMON_CONTRACT_FILE_CHANGED');
 const contract=JSON.parse(text);if(contract.collectorVersion!==CATALOG_COLLECTOR_VERSION)fail('COMMON_CONTRACT_COLLECTOR_VERSION');
 const referencePath=path.join(root,'apps/api/common-schema/check-equivalence-contract.json'),resolvedReference=await fs.realpath(referencePath);
 if(!resolvedReference.startsWith(root+path.sep)||(await fs.lstat(referencePath)).isSymbolicLink())fail('COMMON_CHECK_REFERENCE_PATH_ESCAPE');
 const referenceText=(await fs.readFile(resolvedReference,'utf8')).replace(/\r\n?/g,'\n');if(catalogSha(referenceText)!==COMMON_CHECK_REFERENCE_SHA256)fail('COMMON_CHECK_REFERENCE_FILE_CHANGED');
 const reference=validateCommonCheckReference(JSON.parse(referenceText),contract,COMMON_CATALOG_CONTRACT_SHA256);
 return {...contract,checkReference:reference};
}
async function input(args){argumentsOnly(args);const bundle=await loadCommonSchemaBundle(args.root),contract=await loadCommonCatalogContract(args.root);if(contract.unitManifestSha256!==bundle.manifestSha256)fail('COMMON_CONTRACT_UNIT_MANIFEST_MISMATCH');return {bundle,contract};}
async function settings(c){await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');await c.query("SET LOCAL statement_timeout='10s'");await c.query('SET LOCAL search_path=pg_catalog,public');}
async function evidence(c,bundle,contract,profile,history){
 const started=Date.now(),scope=profile==='base69'?contract.baseScope:contract.commonScope,actual=await collectCommonCatalog(c,scope,{constraintDetails:true}),expected=contract.variants['pg'+actual.major]?.[profile];
 if(!expected)fail('COMMON_CONTRACT_PROFILE_UNSUPPORTED');
 const normalizedConstraintGroups=[];
 if(canonical(actual.records)!==canonical(expected.records)){
  const keys=[...new Set([...Object.keys(actual.records),...Object.keys(expected.records)])].filter(k=>actual.records[k]!==expected.records[k]),drift=[];
  for(const key of keys){const comparison=compareCommonConstraintGroup({reference:contract.checkReference,major:actual.major,profile,key,actualRows:actual.constraintDetails?.[key],expectedSha256:expected.records[key]});
   if(comparison.matches&&comparison.normalized)normalizedConstraintGroups.push(comparison);else drift.push(key);}
  if(drift.length)fail('COMMON_PUBLIC_SCHEMA_DRIFT',drift.slice(0,3).join(','));
 }
 const id=(await c.query("SELECT d.oid::text AS database_oid,current_database() AS database,current_user AS role,inet_server_addr()::text AS server_address,inet_server_port() AS server_port FROM pg_database d WHERE d.datname=current_database()")).rows[0];
 const checked=(await c.query('SELECT clock_timestamp() AS now')).rows[0].now;if(Date.now()-started>30000)fail('COMMON_OBSERVATION_WINDOW_EXCEEDED');
 return {profile,major:actual.major,databaseIdentitySha256:catalogSha(id),sourceSnapshotSha256:catalogSha({identity:id,history}),contractSha256:catalogSha({profile,scope,records:expected.records,major:actual.major}),collectorVersion:CATALOG_COLLECTOR_VERSION,
  comparisonVersion:COMMON_CHECK_COMPARISON_VERSION,rawCatalogSha256:catalogSha(actual.records),normalizedConstraintGroups,
  checkedAt:checked.toISOString(),validUntil:new Date(checked.getTime()+freshMs).toISOString(),recordsVerified:Object.keys(actual.records).length,commonContractVerified:profile!=='base69',baseContractVerified:true,readyToMerge:false,readyToDeploy:false};
}
async function anchors(c,proof,expectedExecutionCount=0,restoreIdentity=null){
 await assertCommonLedger(c);
 if((await c.query('SELECT count(*)::int n FROM public.schema_stream_executions')).rows[0].n!==expectedExecutionCount)fail('COMMON_MIXED_LEGACY_STREAM_UNSUPPORTED');
 const rows=(await c.query('SELECT * FROM public.schema_stream_observations ORDER BY checked_at,id LIMIT 1025')).rows;
 if(rows.length>1024)fail('COMMON_OBSERVATION_HISTORY_LIMIT');
 for(const r of rows){if(r.stream_id!==stream||!(restoreIdentity?restoreIdentity.allows(r.source_snapshot_sha256):r.source_snapshot_sha256===proof.sourceSnapshotSha256)||r.contract_sha256!==proof.contractSha256||r.collector_version!==CATALOG_COLLECTOR_VERSION||!Number.isFinite(new Date(r.checked_at).getTime())||new Date(r.checked_at).getTime()>Date.parse(proof.checkedAt)+1000)fail('COMMON_OBSERVATION_ANCHOR_MISMATCH');}
 return rows;
}
async function verifyInTransaction(c,bundle,contract){
 const history=await readCommonLegacyRows(c),legacy=classifyCommonLegacy(history,bundle.manifest);
 if(legacy==='empty')fail('COMMON_PUBLIC_SCHEMA_NOT_INITIALIZED');
 let profile='legacy169',executions=0;
 if(legacy==='main69'){
  const receipts=await readCommonExecutions(c,bundle);executions=receipts?.length??0;
  if(receipts&&executions===0)fail('COMMON_EMPTY_LEDGER_UNEXPECTED');profile=executions===90?'stream90':'base69';
 }
 const proof=await evidence(c,bundle,contract,profile,history);let observations=[];
 if(profile==='legacy169'&&await commonLedgerExists(c)){observations=await anchors(c,proof);if(!observations.length)fail('COMMON_LEGACY_ANCHOR_REQUIRED');}
 return {...proof,executionReceipts:executions,observations:observations.length,legacyObserved:observations.length>0,executionHistoryComplete:executions===90};
}
export async function inspectVerifiedCommonSchema(args){
 const {bundle,contract}=await input(args);return withCommonSchemaLock(args.pool,true,async c=>{await settings(c);return verifyInTransaction(c,bundle,contract);});
}
export async function applyVerifiedCommonSchema(args){
 const {bundle,contract}=await input(args);return withCommonSchemaLock(args.pool,false,async c=>{
  await settings(c);const history=await readCommonLegacyRows(c),profile=classifyCommonLegacy(history,bundle.manifest);
  if(profile==='legacy169')fail('COMMON_LEGACY_OBSERVATION_REQUIRED');
  if(profile==='main69')await verifyInTransaction(c,bundle,contract);
  await c.query('SET LOCAL search_path=public');const applied=await applyCommonSchemaTransaction(c,bundle);
  const verified=await verifyInTransaction(c,bundle,contract);return {...applied,...verified};
 });
}
export async function adoptLegacyCommonSchema(args){
 const {bundle,contract}=await input(args);return withCommonSchemaLock(args.pool,false,async c=>{
  await settings(c);const history=await readCommonLegacyRows(c);
  if(classifyCommonLegacy(history,bundle.manifest)!=='legacy169')fail('COMMON_ADOPTION_REQUIRES_LEGACY169');
  // Recollect on this connection and transaction. No caller-supplied proof is read.
  const proof=await evidence(c,bundle,contract,'legacy169',history);let existing=[];
  if(await commonLedgerExists(c)){existing=await anchors(c,proof);if(!existing.length)fail('COMMON_LEGACY_ANCHOR_REQUIRED');}
  else{await c.query('SET LOCAL search_path=public');await c.query(commonLedgerDDL);await assertCommonLedger(c);}
  const recent=existing.at(-1);let id=recent?.id,written=false;
  if(!recent||Date.parse(proof.checkedAt)-new Date(recent.checked_at).getTime()>freshMs){
   if(existing.length>=1024)fail('COMMON_OBSERVATION_HISTORY_LIMIT');id=randomUUID();await c.query('INSERT INTO public.schema_stream_observations(id,stream_id,source_snapshot_sha256,contract_sha256,collector_version,checked_at)VALUES($1,$2,$3,$4,$5,$6)',[id,stream,proof.sourceSnapshotSha256,proof.contractSha256,CATALOG_COLLECTOR_VERSION,proof.checkedAt]);written=true;
  }
  const result=await verifyInTransaction(c,bundle,contract);
  return {...result,observationId:id,observationWritten:written,executionReceipts:0,sqlUnitsExecuted:0,legacyHistoryWritten:false,businessSchemaChanged:false,businessRowsWritten:false};
 });
}
// Internal transaction helpers for the separately pinned evolution provider.
export {evidence as collectCommonEvidence,anchors as readCommonObservationAnchors};
