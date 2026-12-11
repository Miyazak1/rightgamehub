import fs from'node:fs';import path from'node:path';import test from'node:test';import assert from'node:assert/strict';import{createHash}from'node:crypto';
import{SELECTED_REVISIONS_FILE,validateSelectedRevisions}from'../../scripts/agent-public-selected-revisions.mjs';
import{paperBoundary}from'../../scripts/verify-agent-main-nonpaper-candidate.mjs';
const root=path.resolve(import.meta.dirname,'../..'),read=p=>fs.readFileSync(path.join(root,p)),sha=s=>createHash('sha256').update(s).digest('hex'),blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
function fixture(){
 const manifest=JSON.parse(read(SELECTED_REVISIONS_FILE)),files=new Map(),index=new Map(),sources=new Map(),plan={main:manifest.main,source:manifest.source,selected:[]};
 for(const r of manifest.files){const bytes=Buffer.from('synthetic original source for '+r.path+'\n'),prior={blob:blob(bytes),bytes};sources.set(r.path,prior);r.sourceBlob=prior.blob;r.sourceLfSha256=sha(bytes);r.deltaSha256=sha(bytes.toString()+'\0'+read(r.path).toString().replace(/\r\n?/g,'\n'));plan.selected.push({path:r.path,sourceBlob:prior.blob});files.set(r.path,read(r.path));index.set(r.path,{blob:r.indexBlob,bytes:read(r.path)});files.set(r.sourceWitness.path,read(r.sourceWitness.path));index.set(r.sourceWitness.path,{blob:'witness-index',bytes:read(r.sourceWitness.path)});}
 const f={manifest,plan,files,index,sources,paperBoundary};f.run=()=>validateSelectedRevisions({manifest,plan,readFile:p=>files.get(p),readIndex:p=>index.get(p),readSource:p=>sources.get(p),paperBoundary:f.paperBoundary});return f;
}
test('all seventy-eight exact revisions require source, index and a source-only witness without release approval',()=>{const r=fixture().run();assert.equal(r.files.size,78);assert.equal(r.summary.originalSelectionRetained,true);assert.equal(r.summary.readyToMerge,false);assert.equal(r.summary.fullRegressionAccepted,false);});
test('a missing revision cannot shrink the original selected scope',()=>{const f=fixture();f.manifest.files.pop();assert.throws(f.run,/SELECTED_REVISION_SCOPE_CHANGED/);});
test('a duplicate cannot replace another selected revision',()=>{const f=fixture();f.manifest.files[1]=structuredClone(f.manifest.files[0]);assert.throws(f.run,/SELECTED_REVISION_PATH_CHANGED/);});
test('an unrelated product file cannot enter through a source revision',()=>{const f=fixture();f.manifest.files[0].path='apps/api/src/unreviewed.mjs';assert.throws(f.run,/SELECTED_REVISION_PATH_CHANGED/);});
test('the selected source blob must still be the original plan decision',()=>{const f=fixture();f.manifest.files[0].sourceBlob='a'.repeat(40);assert.throws(f.run,/SELECTED_ORIGINAL_SOURCE_CHANGED/);});
test('the original Git body must hash to its declared blob',()=>{const f=fixture();f.sources.get(f.manifest.files[0].path).bytes=Buffer.from('changed');assert.throws(f.run,/SELECTED_ORIGINAL_SOURCE_CHANGED/);});
test('a changed fixed-source digest cannot inherit the review',()=>{const f=fixture();f.manifest.files[0].sourceLfSha256='a'.repeat(64);assert.throws(f.run,/SELECTED_ORIGINAL_SOURCE_CHANGED/);});
test('current worktree drift is rejected',()=>{const f=fixture();f.files.set(f.manifest.files[0].path,Buffer.from('changed'));assert.throws(f.run,/SELECTED_CURRENT_OR_INDEX_CHANGED/);});
test('current index drift is independently rejected',()=>{const f=fixture();f.index.get(f.manifest.files[0].path).bytes=Buffer.from('changed');assert.throws(f.run,/SELECTED_CURRENT_OR_INDEX_CHANGED/);});
test('the exact before-to-after source delta remains pinned',()=>{const f=fixture();f.manifest.files[0].deltaSha256='a'.repeat(64);assert.throws(f.run,/SELECTED_REVIEWED_DELTA_CHANGED/);});
test('a matching source witness cannot bypass a domain refusal',()=>{const f=fixture();f.paperBoundary=()=> 'domain';assert.throws(f.run,/SELECTED_DOMAIN_BOUNDARY/);});
test('source-only witnesses cannot grant behavioral approval',()=>{const f=fixture();f.manifest.files[0].sourceWitness.scope='behavior-accepted';assert.throws(f.run,/SELECTED_SOURCE_WITNESS_REQUIRED/);});
test('a witness changed only in the index is refused',()=>{const f=fixture(),w=f.manifest.files[0].sourceWitness;f.index.get(w.path).bytes=Buffer.from('{}');assert.throws(f.run,/SELECTED_WITNESS_OR_INDEX_CHANGED/);});
test('a different witness field cannot attest current source',()=>{const f=fixture();f.manifest.files[0].sourceWitness.lookup=['missing'];assert.throws(f.run,/SELECTED_WITNESS_LOCATION_CHANGED/);});
test('witness paths cannot substitute another selected revision',()=>{const f=fixture(),r=f.manifest.files[0];r.sourceWitness.sourcePathLookup=['result'];assert.throws(f.run,/SELECTED_WITNESS_PATH_CHANGED/);});
test('source review cannot enable release or execution claims',()=>{for(const key of['executionAuthorized','fullRegressionAccepted','readyToMerge','readyToDeploy']){const f=fixture();f.manifest[key]=true;assert.throws(f.run,/SELECTED_REVISION_NOT_RELEASE_APPROVAL/);}});
test('a different baseline cannot inherit the source review',()=>{const f=fixture();f.plan.source='a'.repeat(40);assert.throws(f.run,/SELECTED_REVISION_BASELINE_CHANGED/);});
