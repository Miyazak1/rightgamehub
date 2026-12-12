import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';import {createHash} from 'node:crypto';
import {CANDIDATE_DISPOSITIONS_FILE,validateCandidateDispositions} from '../../scripts/agent-public-candidate-dispositions.mjs';
const root=path.resolve(import.meta.dirname,'../..'),git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8',maxBuffer:16*1024**2}),plan=JSON.parse(fs.readFileSync(path.join(root,'docs/releases/agent-main-nonpaper-split-20261203.json'))),manifest=JSON.parse(fs.readFileSync(path.join(root,CANDIDATE_DISPOSITIONS_FILE))),artifact=manifest.entries[0].path,legacy=manifest.entries[0].legacyEntry,evidence=manifest.entries[0].evidence.path;
const proof=JSON.parse(fs.readFileSync(path.join(root,evidence))),files=Object.keys(proof.implementationAndVerificationLfSha256),indexed=new Map(git('ls-files','--stage','-z').split('\0').filter(Boolean).map(s=>{const m=s.match(/^\d+ ([a-f0-9]{40}) 0\t(.+)$/);assert(m);return[m[2],m[1]];})),source=new Map([artifact,legacy,proof.historicalTest.path].map(p=>[p,git('show',plan.source+':'+p)])),current=new Map([evidence,...files].map(p=>[p,fs.readFileSync(path.join(root,p),'utf8')])),staged=new Map([evidence,...files].map(p=>[p,git('show',':'+p)])),local=fs.existsSync(path.join(root,artifact))?fs.readFileSync(path.join(root,artifact),'utf8'):source.get(artifact);
function fixture(){const index=new Map(indexed);index.delete(artifact);return {plan:structuredClone(plan),manifest:structuredClone(manifest),index,base:new Map(),readSource:p=>source.get(p),readCurrent:p=>current.get(p),readIndex:p=>staged.get(p),readLocal:p=>p===artifact?local:null};}
function replacedEvidence(change){const f=fixture(),p=structuredClone(proof);change(p);const text=JSON.stringify(p),a=f.readCurrent,b=f.readIndex;f.readCurrent=q=>q===evidence?text:a(q);f.readIndex=q=>q===evidence?text:b(q);f.manifest.entries[0].evidence.lfSha256=createHash('sha256').update(text).digest('hex');return f;}
test('one reviewed incident artifact leaves delivery selection with its source and all original decisions retained',()=>{
 const f=fixture(),snapshot=JSON.stringify(f.plan),r=validateCandidateDispositions(f);assert.equal(r.selected.length,f.plan.selected.length-1);assert.equal(r.originalDecisions,f.plan.selected.length);assert.deepEqual([...r.paths],[artifact]);assert(r.selected.every(p=>p.path!==artifact));assert(r.dispositions[0].localArtifactRetained);assert.equal(JSON.stringify(f.plan),snapshot);if(fs.existsSync(path.join(root,artifact)))assert.equal(fs.readFileSync(path.join(root,artifact),'utf8'),local);
});
test('product files, tests, unknown operators and extra dispositions cannot use this review',()=>{
 for(const p of ['apps/api/src/runtime.mjs','tests/platform/qq-native-reception-recovery.test.mjs','scripts/unknown-operator.mjs']){const f=fixture();f.manifest.entries[0].path=p;assert.throws(()=>validateCandidateDispositions(f),/EXACT_ARTIFACT_REQUIRED/);}
 const f=fixture();f.manifest.entries.push(structuredClone(f.manifest.entries[0]));assert.throws(()=>validateCandidateDispositions(f),/BASELINE_INVALID/);
});
test('a changed baseline, source blob, incident implementation or local artifact is refused',()=>{
 for(const key of ['main','source','originalSelectedCount']){const f=fixture();f.manifest[key]='changed';assert.throws(()=>validateCandidateDispositions(f),/BASELINE_INVALID/);}
 {const f=fixture();f.manifest.entries[0].sourceBlob='0'.repeat(40);assert.throws(()=>validateCandidateDispositions(f),/EXACT_ARTIFACT_REQUIRED/);}
 for(const p of [artifact,legacy]){const f=fixture(),read=f.readSource;f.readSource=q=>read(q)+(q===p?'\nchanged':'');assert.throws(()=>validateCandidateDispositions(f),/SOURCE_CHANGED/);}
 {const f=fixture();f.readLocal=()=>local+'\nchanged';assert.throws(()=>validateCandidateDispositions(f),/LOCAL_ARTIFACT_CHANGED/);}
});
test('an existing main artifact or still-indexed artifact is not silently exempted',()=>{
 for(const key of ['base','index']){const f=fixture();f[key].set(artifact,manifest.entries[0].sourceBlob);assert.throws(()=>validateCandidateDispositions(f),/EXACT_ARTIFACT_REQUIRED/);}
});
test('changed evidence is refused even if it appears only in the worktree or only in the index',()=>{
 for(const key of ['readCurrent','readIndex']){const f=fixture(),read=f[key];f[key]=p=>read(p)+(p===evidence?'\nchanged':'');assert.throws(()=>validateCandidateDispositions(f),/EVIDENCE_CHANGED/);}
});
test('a rehashed claim cannot relax the original limits, historical cases or passing proof requirements',()=>{
 for(const change of [p=>p.limits.dailyRestarts=3,p=>p.limits.cooldownMilliseconds=1,p=>p.limits.attemptHistoryReset=true,p=>p.historicalTest.onlyImportRetargeted=false,p=>p.units.fail=1,p=>p.units.skipped=1,p=>p.extraction[1].name=p.extraction[0].name,p=>p.isolated.existingContainersUnchanged=false,p=>p.oldTasksRetried=true])assert.throws(()=>validateCandidateDispositions(replacedEvidence(change)),/PUBLIC_REPLACEMENT_REQUIRED/);
});
test('a rehashed replacement claim cannot substitute or omit one of the five required files',()=>{
 const f=replacedEvidence(p=>{delete p.implementationAndVerificationLfSha256['apps/qq-channel/src/recovery-policy.mjs'];p.implementationAndVerificationLfSha256['apps/api/src/runtime.mjs']='0'.repeat(64);});assert.throws(()=>validateCandidateDispositions(f),/REPLACEMENT_SCOPE_INVALID/);
});
test('every public replacement stays indexed and unchanged; historical test body cannot be weakened',()=>{
 for(const p of files){const f=fixture();f.index.delete(p);assert.throws(()=>validateCandidateDispositions(f),/REPLACEMENT_CHANGED/);const g=fixture(),read=g.readIndex;g.readIndex=q=>read(q)+(q===p?'\nchanged':'');assert.throws(()=>validateCandidateDispositions(g),/REPLACEMENT_CHANGED/);}
 const f=fixture(),read=f.readCurrent;f.readCurrent=p=>read(p)+(p===proof.historicalTest.path?'\nchanged':'');assert.throws(()=>validateCandidateDispositions(f),/HISTORICAL_TEST_CHANGED/);
});
test('a fresh checkout does not require the excluded local historical artifact',()=>{
 const f=fixture();f.readLocal=()=>null;const r=validateCandidateDispositions(f);assert.equal(r.dispositions[0].localArtifactRetained,false);assert.equal(r.paths.size,1);
});
test('without a disposition manifest the complete original selection remains required',()=>{
 const f=fixture();f.manifest=null;const r=validateCandidateDispositions(f);assert.equal(r.paths.size,0);assert.deepEqual(r.selected,plan.selected);
});
