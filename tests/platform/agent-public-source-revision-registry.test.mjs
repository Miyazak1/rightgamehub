import fs from 'node:fs';import path from 'node:path';import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {SOURCE_REVISION_REGISTRY_FILE,CONTRACT_RESTORATION_FILE,createSourceRevisionResolver,createContractRestorationResolver} from '../../scripts/agent-public-source-revision-registry.mjs';
import {execFileSync} from 'node:child_process';
import {sourceLfSha256} from '../../scripts/agent-public-historical-source-revisions.mjs';
import {paperBoundary} from '../../scripts/verify-agent-main-nonpaper-candidate.mjs';
const root=path.resolve(import.meta.dirname,'../..'),original=JSON.parse(fs.readFileSync(path.join(root,SOURCE_REVISION_REGISTRY_FILE))),cache=new Map();
const read=p=>{if(!cache.has(p))cache.set(p,fs.readFileSync(path.join(root,p)));return cache.get(p);},blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
function fixture(){const registry=structuredClone(original),files=new Map(),indexes=new Map(),readFile=p=>files.get(p)??read(p),readIndex=p=>{const bytes=Buffer.from(readFile(p).toString().replace(/\r\n?/g,'\n'));return indexes.get(p)??{bytes,blob:blob(bytes)};};return{registry,files,indexes,run:()=>createSourceRevisionResolver({registry,plan:{main:original.main,source:original.source},readFile,readIndex})};}
test('all fifty-two declared anchors resolve to their exact current indexed source',()=>{const f=fixture(),r=f.run();assert.equal(r.summary.changedPaths,39);assert.equal(r.summary.reviewedRevisionReceipts,12);assert.equal(r.summary.historicalAnchors,52);for(const c of f.registry.chains){assert.equal(r.resolve(c.path,c.previousLfSha256),c.lfSha256);for(const e of c.edges)assert.equal(r.resolve(e.path,e.before),c.lfSha256);}assert.equal(r.summary.behavioralAcceptanceGranted,false);});
test('undeclared hashes for a changed path fail closed',()=>{const r=fixture().run();assert.throws(()=>r.resolve('apps/api/src/agent-common-schema.mjs','a'.repeat(64)),/UNREVIEWED_SOURCE_REVISION/);});
test('a hash for another path grants no source transition',()=>{const f=fixture(),r=f.run(),c=f.registry.chains[0];assert.equal(r.resolve('apps/api/src/not-declared.mjs',c.previousLfSha256),c.previousLfSha256);});
test('unknown receipt cannot replace a reviewed record',()=>{const f=fixture();f.registry.reviewedReceipts[0].path='docs/releases/arbitrary-receipt.json';assert.throws(f.run,/REVISION_RECEIPT_NOT_REVIEWED/);});
test('missing review record cannot shrink the scope',()=>{const f=fixture();f.registry.reviewedReceipts.pop();assert.throws(f.run,/REVISION_REVIEW_SCOPE_CHANGED/);});
test('scope cannot declare merge or deploy approval',()=>{for(const key of ['readyToMerge','readyToDeploy','behavioralAcceptanceGranted']){const f=fixture();f.registry[key]=true;assert.throws(f.run,/REVISION_REGISTRY_CANNOT_GRANT_RELEASE/);}});
test('a revision record changed after review fails its exact receipt binding',()=>{const f=fixture(),b=f.registry.reviewedReceipts[0];f.files.set(b.path,Buffer.from('{}'));assert.throws(f.run,/REVISION_RECEIPT_OR_INDEX_CHANGED/);});
test('a correct worktree receipt with different staged content is rejected',()=>{const f=fixture(),b=f.registry.reviewedReceipts[0];f.indexes.set(b.path,{blob:'b'.repeat(40),bytes:Buffer.from('{}')});assert.throws(f.run,/REVISION_RECEIPT_OR_INDEX_CHANGED/);});
test('changed product source cannot inherit an old revision',()=>{const f=fixture(),t=f.registry.currentPaths[0];f.files.set(t.path,Buffer.from(read(t.path)+'\n// unreviewed\n'));assert.throws(f.run,/REVISION_SOURCE_OR_INDEX_CHANGED/);});
test('a source staged blob mismatch is rejected independently',()=>{const f=fixture(),t=f.registry.currentPaths[0];f.indexes.set(t.path,{blob:'c'.repeat(40),bytes:read(t.path)});assert.throws(f.run,/REVISION_SOURCE_OR_INDEX_CHANGED/);});
test('an arbitrary replacement target hash is rejected before source comparison',()=>{const f=fixture();f.registry.currentPaths[0].lfSha256='b'.repeat(64);assert.throws(f.run,/REVISION_TARGET_HASH_CHANGED/);});
test('a current witness for an unrelated path is rejected',()=>{const f=fixture();f.registry.currentPaths[0].currentSourceBinding.lookup=['implementationLfSha256','unrelated'];assert.throws(f.run,/REVISION_JSON_LOCATION_CHANGED/);});
test('cutting a chain is not a source waiver',()=>{const f=fixture();f.registry.chains[0].edges=[];assert.throws(f.run,/REVISION_CHAIN_NOT_REVIEWED/);});
test('duplicate anchors cannot replace a different anchor',()=>{const f=fixture();f.registry.chains[1]=structuredClone(f.registry.chains[0]);assert.throws(f.run,/REVISION_ANCHOR_UNKNOWN_OR_DUPLICATE/);});
test('missing current targets cannot shrink source coverage',()=>{const f=fixture();f.registry.currentPaths.pop();assert.throws(f.run,/REVISION_CURRENT_SCOPE_CHANGED/);});
test('changing the accepted source baseline is rejected',()=>{const f=fixture();f.registry.source='d'.repeat(40);assert.throws(f.run,/REVISION_REGISTRY_BASELINE_CHANGED/);});
test('nonpaper control-file naming is recognized while mixed domain imports are still rejected',()=>{const p='scripts/verify-agent-main-nonpaper-candidate.mjs';assert.equal(paperBoundary(p,''),null);assert(paperBoundary(p,"import './paper-study-worker.mjs'"));assert(paperBoundary('apps/api/src/agent-paper-analysis.mjs',''));});
test('changing an edge record and rebinding its hash still fails the frozen edge witness',()=>{const f=fixture(),e=f.registry.chains[0].edges[0],binding=f.registry.reviewedReceipts.find(r=>r.path===e.receipt),value=JSON.parse(read(e.receipt));let at=value;for(const k of e.jsonPath.slice(2).split('.'))at=at[k];at.lfSha256='f'.repeat(64);const bytes=Buffer.from(JSON.stringify(value));f.files.set(e.receipt,bytes);binding.lfSha256=sourceLfSha256(bytes);assert.throws(f.run,/REVISION_AUDIT_RECEIPT_CHANGED/);});

function contractFixture(){
 const record=JSON.parse(read(CONTRACT_RESTORATION_FILE)),plan={main:original.main,source:original.source},files=new Map(),indexes=new Map(),gitObjects=new Map();
 const readFile=p=>files.get(p)??read(p),readIndex=p=>indexes.get(p)??{bytes:readFile(p),blob:record.files.find(r=>r.path===p).sourceBlob};
 const readGit=ref=>{if(!gitObjects.has(ref))gitObjects.set(ref,{blob:execFileSync('git',['rev-parse',ref],{cwd:root,encoding:'utf8',windowsHide:true}).trim(),bytes:execFileSync('git',['show',ref],{cwd:root,windowsHide:true})});return gitObjects.get(ref);};
 return {record,plan,files,indexes,gitObjects,readGit,run:()=>createContractRestorationResolver({record,plan,readFile,readIndex,readGit})};
}
test('restored public contracts have exact reachable main and source endpoints without granting image acceptance',()=>{
 const f=contractFixture(),r=f.run();assert.equal(r.summary.restoredContractPaths,4);assert.equal(r.summary.behavioralAcceptanceGranted,false);assert.equal(r.summary.readyToDeploy,false);
 for(const row of f.record.files){assert.equal(r.resolve(row.path,row.previousLfSha256),row.currentLfSha256);assert.equal(r.resolve(row.path,row.currentLfSha256),row.currentLfSha256);}
 assert.equal(r.resolve('unrelated.mjs','a'.repeat(64)),'a'.repeat(64));
});
test('restoration rejects another baseline, a truncated scope and a release approval claim',()=>{
 for(const mutate of [f=>f.record.source='a'.repeat(40),f=>f.record.files.pop(),f=>f.record.readyToDeploy=true,f=>f.record.finalImagesRequireRebuild=false]){const f=contractFixture();mutate(f);assert.throws(f.run,/CONTRACT_RESTORATION_/);}
});
test('restoration rejects altered prior bytes, changed fixed-source blob and unknown anchor',()=>{
 {const f=contractFixture();f.record.files[0].previousLfSha256='b'.repeat(64);assert.throws(f.run,/CONTRACT_RESTORATION_PRIOR_CHANGED/);}
 {const f=contractFixture();f.record.files[0].sourceBlob='b'.repeat(40);assert.throws(f.run,/CONTRACT_RESTORATION_SOURCE_CHANGED/);}
 {const f=contractFixture(),r=f.run();assert.throws(()=>r.resolve(f.record.files[0].path,'b'.repeat(64)),/UNREVIEWED_CONTRACT_RESTORATION/);}
});
test('restoration independently rejects worktree edits and staged source substitution',()=>{
 {const f=contractFixture(),row=f.record.files[0];f.files.set(row.path,Buffer.from(read(row.path)+'\n// changed\n'));assert.throws(f.run,/CONTRACT_RESTORATION_INDEX_OR_SOURCE_CHANGED/);}
 {const f=contractFixture(),row=f.record.files[0];f.indexes.set(row.path,{blob:'b'.repeat(40),bytes:read(row.path)});assert.throws(f.run,/CONTRACT_RESTORATION_INDEX_OR_SOURCE_CHANGED/);}
});
