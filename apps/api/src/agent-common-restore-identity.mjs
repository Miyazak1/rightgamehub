// Validate immutable recovery events. This reader never writes, changes an
// observation/transition, or automatically authorizes a new database identity.
import {catalogSha} from './agent-common-schema-catalog.mjs';
export const COMMON_RESTORE_IDENTITY_VERSION='common-restore-identity-v1';
const sha=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),zero='0'.repeat(64),fail=()=>{throw Object.assign(Error('COMMON_RESTORE_BINDINGS_INVALID'),{code:'COMMON_RESTORE_BINDINGS_INVALID'});};
export function commonLineagePrefixSha({executions,observations,transitions,bindings},prefix){
 if(!prefix||Object.keys(prefix).sort().join(',')!=='bindings,executions,observations,transitions')fail();
 const rows={};for(const [key,values]of Object.entries({executions,observations,transitions,bindings})){
  if(!Array.isArray(values)||!Number.isSafeInteger(prefix[key])||prefix[key]<0||prefix[key]>values.length)fail();rows[key]=values.slice(0,prefix[key]);
 }
 return catalogSha(rows);
}
export function validateCommonRestoreBindings({bindings,executions,observations,transitions,origin,revision,currentSnapshotSha256,legacyHistorySha256,releaseAt,contractAt,checkedAt}){
 if(!Array.isArray(bindings)||bindings.length>256||!Array.isArray(executions)||!Array.isArray(observations)||!Array.isArray(transitions)||!['stream90','legacy169'].includes(origin)||
  !Number.isSafeInteger(revision)||revision<0||!sha(currentSnapshotSha256)||!sha(legacyHistorySha256)||typeof releaseAt!=='function'||typeof contractAt!=='function'||!Number.isFinite(Date.parse(checkedAt)))fail();
 let previous=null,previousTime=-Infinity;const edges=new Map(),targets=new Set();
 for(const [i,row]of bindings.entries()){
  const sourceRevision=row.source_revision,targetRevision=row.target_revision,time=Date.parse(row.recorded_at),prefix=row.lineage_prefix,release=releaseAt(targetRevision);
  if(row.stream_id!=='agent-common-v1'||row.binding_ordinal!==i+1||row.origin_kind!==origin||!Number.isSafeInteger(sourceRevision)||sourceRevision<0||!Number.isSafeInteger(targetRevision)||targetRevision<3||targetRevision<sourceRevision||targetRevision>revision||
   ![row.source_snapshot_sha256,row.target_snapshot_sha256,row.source_contract_sha256,row.target_contract_sha256,row.release_sha256,row.legacy_history_sha256,row.archive_sha256,row.lineage_sha256,row.parent_binding_sha256].every(sha)||
   row.source_snapshot_sha256===row.target_snapshot_sha256||row.legacy_history_sha256!==legacyHistorySha256||row.source_contract_sha256!==contractAt(sourceRevision)||row.target_contract_sha256!==contractAt(targetRevision)||row.release_sha256!==release?.releaseSha256||
   !Number.isFinite(time)||time<previousTime||time>Date.parse(checkedAt)+1000||row.parent_binding_sha256!==(previous?catalogSha(previous):zero)||previous&&row.source_snapshot_sha256!==previous.target_snapshot_sha256||
   edges.has(row.source_snapshot_sha256)||targets.has(row.target_snapshot_sha256))fail();
  const sourceReleases=Array.from({length:sourceRevision},(_,j)=>releaseAt(j+1));if(sourceReleases.some(r=>!Array.isArray(r?.units)))fail();
  const expectedExecutions=(origin==='stream90'?90:0)+sourceReleases.reduce((n,r)=>n+r.units.length,0);
  if(!prefix||prefix.bindings!==i||prefix.transitions!==sourceRevision||prefix.executions!==expectedExecutions||origin==='stream90'&&prefix.observations!==0||origin==='legacy169'&&prefix.observations<1||
   commonLineagePrefixSha({executions,observations,transitions,bindings},prefix)!==row.lineage_sha256)fail();
  edges.set(row.source_snapshot_sha256,row.target_snapshot_sha256);targets.add(row.target_snapshot_sha256);previous=row;previousTime=time;
 }
 // Require one contiguous, acyclic path whose head is this actual database.
 if(previous&&previous.target_snapshot_sha256!==currentSnapshotSha256)fail();
 for(const start of edges.keys()){let value=start;const visited=new Set();while(edges.has(value)){if(visited.has(value))fail();visited.add(value);value=edges.get(value);}if(value!==currentSnapshotSha256)fail();}
 const allows=snapshot=>{
  if(!sha(snapshot))return false;let value=snapshot;const seen=new Set();while(edges.has(value)){if(seen.has(value))return false;seen.add(value);value=edges.get(value);}return value===currentSnapshotSha256;
 };
 return Object.freeze({allows,count:bindings.length,headSha256:previous?catalogSha(previous):zero,version:COMMON_RESTORE_IDENTITY_VERSION});
}
