// Supplemental file provenance only. Neither a matching source witness nor a
// historical acceptance record grants host execution or whole-release approval.
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {sourceLfSha256} from './agent-public-historical-source-revisions.mjs';
export const COMPONENT_ADMISSIONS_FILE='docs/releases/agent-public-component-admissions-20261208.json';
const inventoryHash='f3b1962638cbc996bd98646790ba8e1da19cf7d5f39390ddda368e2b7429920b';
const heldFiles=['scripts/agent-production-baseline-readonly.cjs','scripts/agent-server-readonly-probe.cjs','tests/platform/support/agent-production-permission-cases.cjs'];
const mutableReviewDocs=['docs/agent-public-remaining-work-20261206.zh-CN.md','docs/agent-public-source-revision-review-20261208.zh-CN.md'];
const ensure=(ok,code)=>{if(!ok)throw Error(code);},hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h),sha=b=>createHash('sha256').update(b).digest('hex'),blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const at=(v,t)=>{ensure(Array.isArray(t)&&t.length,'COMPONENT_WITNESS_LOCATION_REQUIRED');for(const k of t){ensure(typeof k==='string'&&k!=='__proto__'&&k!=='constructor'&&v&&Object.hasOwn(v,k),'COMPONENT_WITNESS_LOCATION_CHANGED');v=v[k];}return v;};
export function componentFileRole(p){
 if(/^docs\/agent-public-[a-z0-9.-]+\.md$/i.test(p))return'review-document';
 if(/^docs\/releases\/agent-public-[a-z0-9.-]+\.json$/.test(p))return'evidence-or-reference';
 if(/^scripts\/[a-z0-9-]+\.[mc]js$/.test(p))return heldFiles.includes(p)?'reviewed-readonly-projection':p.startsWith('scripts/agent-public-')?'public-host-contract':'local-verifier';
 if(/^tests\/platform\/(?:[a-z0-9-]+(?:\.test)?\.[mc]js|fixtures\/researcher-qa\/[a-z0-9-]+\.json|support\/agent-production-permission-cases\.cjs)$/.test(p))return p.includes('.test.')?'test':'fixture';
 return null;
}
export function validateComponentAdmissions({manifest,plan,readFile,readIndex,readSource,paperBoundary}){
 ensure(manifest?.schemaVersion==='agent-public-component-admissions-v1'&&manifest.main===plan.main&&manifest.source===plan.source,'COMPONENT_BASELINE_CHANGED');
 ensure(manifest.readyToMerge===false&&manifest.readyToDeploy===false&&manifest.executionAuthorized===false&&manifest.fullRegressionAccepted===false,'COMPONENT_ADMISSION_CANNOT_GRANT_RELEASE');
 ensure(typeof manifest.inventoryRaw==='string'&&sha(manifest.inventoryRaw)===inventoryHash,'COMPONENT_FROZEN_INVENTORY_CHANGED');
 const inventory=JSON.parse(manifest.inventoryRaw);ensure(inventory.main===plan.main&&inventory.source===plan.source&&inventory.readyToMerge===false&&inventory.unreviewed.length===199,'COMPONENT_INVENTORY_SCOPE_CHANGED');
 const expected=new Map(inventory.unreviewed.map(r=>[r.path,r.indexBlob])),files=new Map(),docs=new Map(),held=new Set(),receiptFiles=new Set(),counts={scripts:0,tests:0,documents:0};
 function document(b){ensure(b&&/^docs\/releases\/agent-public-[a-z0-9.-]+\.json$/.test(b.path)&&hash(b.lfSha256),'COMPONENT_WITNESS_BINDING_INVALID');if(docs.has(b.path)){ensure(docs.get(b.path).hash===b.lfSha256,'COMPONENT_WITNESS_CONFLICT');return docs.get(b.path).value;}const bytes=readFile(b.path),index=readIndex(b.path);ensure(sourceLfSha256(bytes)===b.lfSha256&&sourceLfSha256(index.bytes)===b.lfSha256,'COMPONENT_WITNESS_OR_INDEX_CHANGED');const value=JSON.parse(bytes);docs.set(b.path,{hash:b.lfSha256,value});receiptFiles.add(b.path);return value;}
 const revised=new Map();
 if(manifest.componentRevision){
  const revision=document(manifest.componentRevision),scope=['scripts/agent-public-release-common.mjs','tests/platform/agent-public-release-common.test.mjs'];
  ensure(revision.schemaVersion==='agent-public-component-revision-v1'&&revision.behavioralAcceptanceGranted===false&&revision.readyToMerge===false&&revision.readyToDeploy===false,'COMPONENT_REVISION_CANNOT_GRANT_RELEASE');
  ensure(Array.isArray(revision.files)&&JSON.stringify(revision.files.map(r=>r.path))===JSON.stringify(scope),'COMPONENT_REVISION_SCOPE_CHANGED');
  for(const r of revision.files){const prior=manifest.files.find(f=>f.path===r.path);
   ensure(typeof r.previousBody==='string'&&prior&&sourceLfSha256(r.previousBody)===prior.lfSha256&&r.previousLfSha256===prior.lfSha256&&blob(Buffer.from(r.previousBody))===prior.indexBlob&&r.previousBlob===prior.indexBlob&&prior.indexBlob===expected.get(r.path),'COMPONENT_REVISION_PRIOR_CHANGED');
   ensure(hash(r.lfSha256)&&r.lfSha256!==r.previousLfSha256&&/^[a-f0-9]{40}$/.test(r.indexBlob),'COMPONENT_REVISION_TARGET_INVALID');revised.set(r.path,r);
  }
 }
 // This successor has a separate, fixed scope. It cannot rewrite the frozen
 // cohort or replace the earlier environment-inventory revision.
 ensure(manifest.hostBarrierRevision?.path==='docs/releases/agent-public-host-barrier-concurrency-revision-20261211.json','COMPONENT_HOST_BARRIER_REVISION_REQUIRED');
 const hostRevision=document(manifest.hostBarrierRevision);
 ensure(hostRevision.schemaVersion==='agent-public-host-barrier-concurrency-revision-v1'&&hostRevision.behavioralAcceptanceGranted===false&&hostRevision.readyToMerge===false&&hostRevision.readyToDeploy===false,'COMPONENT_HOST_REVISION_CANNOT_GRANT_RELEASE');
 const hostScope=['scripts/agent-public-host-barrier.mjs','tests/platform/agent-public-host-barrier.test.mjs'];
 ensure(Array.isArray(hostRevision.files)&&JSON.stringify(hostRevision.files.map(r=>r.path))===JSON.stringify(hostScope),'COMPONENT_HOST_REVISION_SCOPE_CHANGED');
 for(const r of hostRevision.files){const prior=manifest.files.find(f=>f.path===r.path);
  ensure(prior&&!revised.has(r.path)&&typeof r.previousBody==='string'&&sourceLfSha256(r.previousBody)===prior.lfSha256&&r.previousLfSha256===prior.lfSha256&&blob(Buffer.from(r.previousBody))===prior.indexBlob&&r.previousBlob===prior.indexBlob&&prior.indexBlob===expected.get(r.path),'COMPONENT_HOST_REVISION_PRIOR_CHANGED');
  ensure(hash(r.lfSha256)&&r.lfSha256!==r.previousLfSha256&&/^[a-f0-9]{40}$/.test(r.indexBlob),'COMPONENT_HOST_REVISION_TARGET_INVALID');revised.set(r.path,r);
 }
 ensure(Array.isArray(manifest.files)&&manifest.files.length===expected.size,'COMPONENT_FILE_SCOPE_CHANGED');
 for(const f of manifest.files){
  ensure(expected.has(f.path)&&!files.has(f.path)&&componentFileRole(f.path)===f.role&&f.role!==null,'COMPONENT_FILE_UNKNOWN_OR_DUPLICATE');
  ensure(hash(f.lfSha256)&&typeof f.review==='string'&&f.review.length>=40,'COMPONENT_FILE_REVIEW_REQUIRED');
  const bytes=readFile(f.path),index=readIndex(f.path),revision=revised.get(f.path),effective=revision??f;ensure(sourceLfSha256(bytes)===effective.lfSha256&&sourceLfSha256(index.bytes)===effective.lfSha256&&index.blob===effective.indexBlob,'COMPONENT_SOURCE_OR_INDEX_CHANGED');
  if(f.indexBlob!==expected.get(f.path)){ensure(mutableReviewDocs.includes(f.path)&&f.documentRevision?.previousIndexBlob===expected.get(f.path)&&f.documentRevision.lfSha256===f.lfSha256,'COMPONENT_POST_INVENTORY_CHANGE_NOT_REVIEWED');}
  ensure(paperBoundary(f.path,bytes.toString())===null,'COMPONENT_DOMAIN_BOUNDARY');
  if(f.path.startsWith('docs/')){ensure(f.sourceWitness===undefined,'COMPONENT_DOCUMENT_CANNOT_ATTEST_ITSELF');counts.documents++;}
  else{
   const w=f.sourceWitness,v=document(w);ensure(w.scope==='source-bytes-only'&&at(v,w.lookup)===f.lfSha256,'COMPONENT_SOURCE_WITNESS_CHANGED');if(w.sourcePathLookup)ensure(at(v,w.sourcePathLookup)===f.path,'COMPONENT_SOURCE_WITNESS_PATH_CHANGED');else ensure(w.lookup.at(-1)===f.path,'COMPONENT_SOURCE_WITNESS_PATH_REQUIRED');counts[f.path.startsWith('scripts/')?'scripts':'tests']++;
  }
  const prior=plan.held.find(r=>r.path===f.path);
  if(prior){
   ensure(heldFiles.includes(f.path)&&prior.decision==='hold-shared-paper-wiring'&&f.origin?.kind==='reviewed-public-subset','COMPONENT_HELD_SCOPE_CHANGED');
   const source=readSource(f.path);ensure(source&&source.blob===f.origin.sourceBlob&&blob(source.bytes)===source.blob&&sourceLfSha256(source.bytes)===f.origin.sourceLfSha256,'COMPONENT_HELD_FIXED_SOURCE_CHANGED');let text=source.bytes.toString().replace(/\r\n?/g,'\n');
   if(f.path.startsWith('scripts/')){
    const d=document(f.projectionData),entry=d.files.find(r=>r.path===f.path);ensure(entry&&entry.excludedPrivateAuditQueries.length===2,'COMPONENT_READONLY_PROJECTION_REQUIRED');
    for(const [i,name]of entry.excludedPrivateAuditQueries.entries()){const literal=','+JSON.stringify([name,i===0?'status':'state']).replace(/"/g,"'");ensure(text.split(literal).length===2,'COMPONENT_READONLY_PROJECTION_CHANGED');text=text.replace(literal,'');}
   }else{
    const d=document(f.projectionData),m=text.match(/const nine=(\[\[.*?\]\]);/);ensure(m&&d.syntheticOnly===true&&d.runtimeRegistration===false&&d.existingPermissionsAreNotFeatureEnablement===true,'COMPONENT_HISTORICAL_AUTHORITY_ARRAY_REQUIRED');const grants=JSON.parse(m[1].replace(/'/g,'"'));ensure(sha(JSON.stringify(grants))===d.sourceArrayJsonSha256&&JSON.stringify(grants)===JSON.stringify(d.grants),'COMPONENT_HISTORICAL_AUTHORITY_DATA_CHANGED');text=text.replace(m[1],"require('../../../docs/releases/agent-public-historical-authority-fixture-20261204.json').grants");
   }
   ensure(sourceLfSha256(text)===f.lfSha256,'COMPONENT_HELD_PUBLIC_PROJECTION_CHANGED');held.add(f.path);
  }else ensure(!f.origin,'COMPONENT_UNDECLARED_ORIGIN');
  files.set(f.path,effective.lfSha256);
 }
 ensure(counts.scripts===57&&counts.tests===48&&counts.documents===94,'COMPONENT_COHORT_COUNTS_CHANGED');ensure(JSON.stringify([...held].sort())===JSON.stringify([...heldFiles].sort())&&JSON.stringify([...manifest.reviewedHeldPublicReplacements].sort())===JSON.stringify([...heldFiles].sort()),'COMPONENT_HELD_REPLACEMENTS_INCOMPLETE');
 return{files,receiptFiles,reviewedHeldPublicReplacements:held,summary:{files:files.size,...counts,heldPublicReplacements:held.size,sourceWitnessIsNotBehavioralAcceptance:true,fullRegressionAccepted:false,executionAuthorized:false,readyToMerge:false,readyToDeploy:false}};
}
export function readComponentAdmissions({root,plan,index,git,paperBoundary}){
 const files=new Map(),staged=new Map(),source=new Map(),readFile=p=>{if(!files.has(p))files.set(p,fs.readFileSync(path.join(root,p)));return files.get(p);},readIndex=p=>{ensure(index.has(p),'COMPONENT_INDEX_REQUIRED:'+p);if(!staged.has(p))staged.set(p,{blob:index.get(p),bytes:Buffer.from(git('show',':'+p))});return staged.get(p);};
 const raw=readFile(COMPONENT_ADMISSIONS_FILE),manifest=JSON.parse(raw),paths=[...new Set([COMPONENT_ADMISSIONS_FILE,...manifest.files.flatMap(f=>[f.path,f.sourceWitness?.path,f.projectionData?.path].filter(Boolean))])];
 for(const p of paths)ensure(index.has(p),'COMPONENT_INDEX_REQUIRED:'+p);
 const packed=execFileSync('git',['cat-file','--batch'],{cwd:root,input:paths.map(p=>index.get(p)+'\n').join(''),windowsHide:true,maxBuffer:64*1024**2});let offset=0;
 for(const p of paths){const end=packed.indexOf(10,offset),m=packed.subarray(offset,end).toString().match(/^([a-f0-9]+) blob (\d+)$/);ensure(m&&m[1]===index.get(p),'COMPONENT_INDEXED_BLOB_REQUIRED');const n=Number(m[2]);staged.set(p,{blob:m[1],bytes:packed.subarray(end+1,end+1+n)});offset=end+n+2;}
 ensure(sourceLfSha256(raw)===sourceLfSha256(readIndex(COMPONENT_ADMISSIONS_FILE).bytes),'COMPONENT_MANIFEST_INDEX_CHANGED');
 const readSource=p=>{if(!source.has(p))source.set(p,{blob:git('rev-parse',plan.source+':'+p).trim(),bytes:Buffer.from(git('show',plan.source+':'+p))});return source.get(p);};
 return validateComponentAdmissions({manifest,plan,readFile,readIndex,readSource,paperBoundary});
}
