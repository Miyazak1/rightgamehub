import test from 'node:test';import assert from 'node:assert/strict';
import {catalogSha} from '../../apps/api/src/agent-common-schema-catalog.mjs';
import {restoreCommonEvolutionIdentity,captureCommonRestoreSource} from '../../apps/api/src/agent-common-schema-evolution.mjs';
import {commonLineagePrefixSha,validateCommonRestoreBindings} from '../../apps/api/src/agent-common-restore-identity.mjs';
const sha=v=>catalogSha(v),snapshot=sha('original'),target=sha('target'),history=sha('legacy'),contractAt=r=>sha('contract-'+r),releaseAt=r=>({releaseSha256:sha('release-'+r),units:[{ordinal:90+r}]});
function fixture(){
 const executions=Array.from({length:3},(_,i)=>({ordinal:91+i,sha:sha('execution-'+i)})),observations=[{id:'observation',source_snapshot_sha256:snapshot}],transitions=Array.from({length:3},(_,i)=>({revision:i+1,source_snapshot_sha256:snapshot})),bindings=[];
 const prefix={executions:3,observations:1,transitions:3,bindings:0},row={id:'binding-1',stream_id:'agent-common-v1',binding_ordinal:1,origin_kind:'legacy169',source_snapshot_sha256:snapshot,target_snapshot_sha256:target,source_revision:3,target_revision:3,
  source_contract_sha256:contractAt(3),target_contract_sha256:contractAt(3),release_sha256:releaseAt(3).releaseSha256,legacy_history_sha256:history,archive_sha256:sha('actual-archive'),lineage_prefix:prefix,
  lineage_sha256:commonLineagePrefixSha({executions,observations,transitions,bindings},prefix),parent_binding_sha256:'0'.repeat(64),recorded_at:'2026-12-05T00:00:00Z'};
 bindings.push(row);return {bindings,executions,observations,transitions,origin:'legacy169',revision:3,currentSnapshotSha256:target,legacyHistorySha256:history,releaseAt,contractAt,checkedAt:'2026-12-05T00:00:01Z'};
}
test('a validated recovery path permits the retained source and current target without changing old metadata',()=>{
 const f=fixture(),before=structuredClone(f.bindings),proof=validateCommonRestoreBindings(f);assert(proof.allows(snapshot));assert(proof.allows(target));assert(!proof.allows(sha('copied-from-another-db')));assert.deepEqual(f.bindings,before);
 const plain={...f,bindings:[],currentSnapshotSha256:snapshot};assert(!validateCommonRestoreBindings(plain).allows(target));assert.equal(validateCommonRestoreBindings(plain).count,0);
});
test('maintenance entry rejects caller approval flags and malformed inputs before connecting',async()=>{
 let calls=0;const pool={connect(){calls++;throw Error('MUST_NOT_CONNECT');}},base={pool,root:process.cwd(),source:{},archiveSha256:'a'.repeat(64)};
 for(const value of [{...base,verified:true},{...base,archiveSha256:'not-a-digest'},base])await assert.rejects(restoreCommonEvolutionIdentity(value),/COMMON_RESTORE_(ARGUMENTS|SOURCE)_INVALID/);
 await assert.rejects(captureCommonRestoreSource({pool,root:process.cwd(),verified:true}),/COMMON_EVOLUTION_ARGUMENTS_INVALID/);assert.equal(calls,0);
});
test('archive metadata cannot excuse missing provenance, changed lineage, bad release, future time, gaps or another target',()=>{
 for(const change of [f=>f.bindings[0].archive_sha256='copied-flag',f=>f.bindings[0].source_contract_sha256=sha('unreviewed'),f=>f.bindings[0].release_sha256=sha('wrong-release'),f=>f.bindings[0].legacy_history_sha256=sha('wrong-history'),f=>f.bindings[0].lineage_prefix.executions=2,
  f=>f.executions[0].sha=sha('changed'),f=>f.observations[0].id='changed',f=>f.transitions[0].revision=9,f=>f.bindings[0].parent_binding_sha256=sha('unknown-parent'),f=>f.bindings[0].binding_ordinal=2,f=>f.bindings[0].recorded_at='2080-01-01',f=>f.currentSnapshotSha256=sha('another-target')]){
  const f=fixture();change(f);assert.throws(()=>validateCommonRestoreBindings(f),/BINDINGS_INVALID/);
 }
});
test('repeated recovery is a contiguous hash-bound path; forks and cycles cannot authorize copied observations',()=>{
 const f=fixture(),next=sha('second-target'),prefix={executions:3,observations:1,transitions:3,bindings:1};
 f.bindings.push({...f.bindings[0],id:'binding-2',binding_ordinal:2,source_snapshot_sha256:target,target_snapshot_sha256:next,archive_sha256:sha('second-archive'),lineage_prefix:prefix,
  lineage_sha256:commonLineagePrefixSha(f,prefix),parent_binding_sha256:catalogSha(f.bindings[0]),recorded_at:'2026-12-05T00:00:01Z'});f.currentSnapshotSha256=next;
 const proof=validateCommonRestoreBindings(f);assert(proof.allows(snapshot));assert(proof.allows(target));assert(proof.allows(next));
 const fork=fixture();fork.bindings.push({...f.bindings[1],source_snapshot_sha256:snapshot});fork.currentSnapshotSha256=next;assert.throws(()=>validateCommonRestoreBindings(fork),/BINDINGS_INVALID/);
 f.bindings[1].target_snapshot_sha256=snapshot;f.currentSnapshotSha256=snapshot;assert.throws(()=>validateCommonRestoreBindings(f),/BINDINGS_INVALID/);
});
test('public-stream restoration retains all ninety base receipts and cannot smuggle in legacy observations',()=>{
 const f=fixture();f.origin='stream90';f.executions=Array.from({length:93},(_,i)=>({ordinal:i+1,sha:sha('public-execution-'+i)}));f.observations=[];
 const row=f.bindings[0];row.origin_kind='stream90';row.lineage_prefix={executions:93,observations:0,transitions:3,bindings:0};row.lineage_sha256=commonLineagePrefixSha(f,row.lineage_prefix);
 assert(validateCommonRestoreBindings(f).allows(snapshot));
 row.lineage_prefix.executions=3;row.lineage_sha256=commonLineagePrefixSha(f,row.lineage_prefix);assert.throws(()=>validateCommonRestoreBindings(f),/BINDINGS_INVALID/);
 row.lineage_prefix.executions=93;f.observations.push({id:'copied-legacy-observation'});row.lineage_prefix.observations=1;row.lineage_sha256=commonLineagePrefixSha(f,row.lineage_prefix);assert.throws(()=>validateCommonRestoreBindings(f),/BINDINGS_INVALID/);
});
