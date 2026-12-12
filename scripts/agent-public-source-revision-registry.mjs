import fs from 'node:fs';import path from 'node:path';
import {HISTORICAL_REVISIONS_FILE,sourceLfSha256,verifyHistoricalSourceRevisions} from './agent-public-historical-source-revisions.mjs';
export const SOURCE_REVISION_REGISTRY_FILE='docs/releases/agent-public-source-revision-registry-20261208.json';
export const CONTRACT_RESTORATION_FILE='docs/releases/agent-public-contract-restoration-20261211.json';
const restoredContractPaths=['packages/contracts/src/schema.mjs','scripts/generate-contracts.mjs','packages/contracts/generated/index.d.ts','packages/contracts/generated/openapi.json'];
// These are individually reviewed revision records, not a file-pattern waiver.
// Adding a record here still requires exact anchors, paths, current index bytes,
// proof bindings and the unchanged original extraction/held-file checks.
const reviewedRecords=[
 'agent-public-common-read-lock-revisions-20261206',
 'agent-public-restored-contract-revisions-20261205',
 'agent-public-historical-source-revisions-20261208',
 'agent-public-restore-identity-revisions-20261205',
 'agent-public-publication-fence-revisions-20261204',
 'agent-public-promotion-revisions-20261204',
 'agent-public-default-build-revisions-20261204',
 'agent-public-build-dependencies-20261204',
 'agent-public-lifecycle-revisions-20261204',
 'agent-public-pending-evidence-reconciliation-20261208',
 'agent-public-client-dependencies-20261204',
 'agent-public-metadata-v3-regression-revisions-20261206',
].map(n=>'docs/releases/'+n+'.json');
const ensure=(v,code)=>{if(!v)throw Error(code);},hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const at=(value,trail)=>{ensure(Array.isArray(trail)&&trail.length>0,'REVISION_JSON_LOCATION_REQUIRED');for(const key of trail){ensure(typeof key==='string'&&key!=='__proto__'&&key!=='constructor'&&value&&Object.hasOwn(value,key),'REVISION_JSON_LOCATION_CHANGED');value=value[key];}return value;};
const edgeAt=(value,location)=>{ensure(typeof location==='string'&&location.startsWith('$.'),'REVISION_EDGE_LOCATION_REQUIRED');return at(value,location.slice(2).split('.'));};

export function createSourceRevisionResolver({registry,plan,readFile,readIndex}){
 ensure(registry?.schemaVersion==='agent-public-source-revision-registry-v1'&&registry.main===plan.main&&registry.source===plan.source,'REVISION_REGISTRY_BASELINE_CHANGED');
 ensure(registry.readyToMerge===false&&registry.readyToDeploy===false&&registry.behavioralAcceptanceGranted===false,'REVISION_REGISTRY_CANNOT_GRANT_RELEASE');
 const documents=new Map(),verifiedFiles=new Set();
 function readBound(binding){
  ensure(binding&&/^docs\/releases\/[a-z0-9-]+\.json$/.test(binding.path)&&hash(binding.lfSha256),'REVISION_RECEIPT_BINDING_INVALID');
  if(documents.has(binding.path)){const d=documents.get(binding.path);ensure(d.hash===binding.lfSha256,'REVISION_RECEIPT_CONFLICT');return d.value;}
  const bytes=readFile(binding.path),indexed=readIndex(binding.path);
  ensure(sourceLfSha256(bytes)===binding.lfSha256&&sourceLfSha256(indexed.bytes)===binding.lfSha256,'REVISION_RECEIPT_OR_INDEX_CHANGED');
  const value=JSON.parse(bytes);documents.set(binding.path,{hash:binding.lfSha256,value});verifiedFiles.add(binding.path);return value;
 }
 const audit=readBound(registry.audit);
 ensure(audit.schemaVersion==='agent-public-source-revision-audit-v1'&&audit.sourceAnchors===475&&audit.missingChainCount===0&&audit.baselineReceiptsMissing.length===0&&audit.receiptIndexMismatches.length===0&&audit.sourceIndexMismatches.length===0,'REVISION_COMPLETE_AUDIT_REQUIRED');
 ensure(Array.isArray(registry.reviewedReceipts)&&registry.reviewedReceipts.length===reviewedRecords.length,'REVISION_REVIEW_SCOPE_CHANGED');
 const approved=new Set();
 for(const binding of registry.reviewedReceipts){
  ensure(reviewedRecords.includes(binding.path)&&!approved.has(binding.path)&&typeof binding.review==='string'&&binding.review.length>=40,'REVISION_RECEIPT_NOT_REVIEWED');approved.add(binding.path);
  ensure(audit.receiptSourceBindings[binding.path]?.lfSha256===binding.lfSha256,'REVISION_AUDIT_RECEIPT_CHANGED');readBound(binding);
 }
 const history=readBound(registry.reviewedReceipts.find(r=>r.path===HISTORICAL_REVISIONS_FILE));
 readBound(history.baselineAudit);for(const r of history.revisions)for(const b of r.currentSourceBindings)readBound(b);
 verifyHistoricalSourceRevisions({manifest:history,readFile,readIndex});
 const expected=new Map(audit.mismatches.map(r=>[r.path+'\0'+r.hash,r])),seen=new Set(),resolutions=new Map(),currentPaths=new Map();
 ensure(Array.isArray(registry.currentPaths)&&registry.currentPaths.length===audit.changedSourcePaths.length&&registry.currentPaths.length===39,'REVISION_CURRENT_SCOPE_CHANGED');
 for(const target of registry.currentPaths){
  ensure(audit.changedSourcePaths.includes(target.path)&&!currentPaths.has(target.path)&&hash(target.lfSha256),'REVISION_TARGET_UNKNOWN_OR_DUPLICATE');
  const witnesses=audit.mismatches.filter(r=>r.path===target.path);ensure(witnesses.every(r=>r.currentLfSha256===target.lfSha256),'REVISION_TARGET_HASH_CHANGED');
  const bytes=readFile(target.path),index=readIndex(target.path);ensure(sourceLfSha256(bytes)===target.lfSha256&&sourceLfSha256(index.bytes)===target.lfSha256&&index.blob===target.indexBlob,'REVISION_SOURCE_OR_INDEX_CHANGED');
  const b=target.currentSourceBinding,value=readBound(b);
  ensure(at(value,b.lookup)===target.lfSha256,'REVISION_CURRENT_PROOF_SOURCE_CHANGED');
  if(b.sourcePathLookup)ensure(at(value,b.sourcePathLookup)===target.path,'REVISION_CURRENT_PROOF_PATH_CHANGED');
  else ensure(b.lookup.at(-1)===target.path,'REVISION_CURRENT_PROOF_PATH_REQUIRED');
  currentPaths.set(target.path,target.lfSha256);
 }
 ensure(Array.isArray(registry.chains)&&registry.chains.length===expected.size,'REVISION_ANCHOR_SCOPE_CHANGED');
 for(const chain of registry.chains){
  const key=chain.path+'\0'+chain.previousLfSha256,original=expected.get(key);
  ensure(original&&!seen.has(key),'REVISION_ANCHOR_UNKNOWN_OR_DUPLICATE');seen.add(key);
  ensure(chain.lfSha256===currentPaths.get(chain.path)&&JSON.stringify(chain.edges)===JSON.stringify(original.recordedEdges),'REVISION_CHAIN_NOT_REVIEWED');
  let current=chain.previousLfSha256;
  for(const e of chain.edges){
   ensure(e.path===chain.path&&e.before===current&&approved.has(e.receipt),'REVISION_CHAIN_DISCONNECTED');
   const record=edgeAt(documents.get(e.receipt).value,e.jsonPath);
   ensure(record.path===e.path&&(record.previousLfSha256??record.beforeLfSha256)===e.before&&(record.lfSha256??record.afterLfSha256)===e.after,'REVISION_EDGE_PROOF_CHANGED');
   resolutions.set(e.path+'\0'+e.before,chain.lfSha256);current=e.after;
  }
  ensure(current===chain.lfSha256&&chain.edges.length>0,'REVISION_CHAIN_TARGET_REQUIRED');
 }
 return {resolve(p,prior){const current=currentPaths.get(p);if(!current||prior===current)return prior;const result=resolutions.get(p+'\0'+prior);ensure(result===current,'UNREVIEWED_SOURCE_REVISION:'+p);return result;},paths:new Set(currentPaths.keys()),verifiedReceiptFiles:verifiedFiles,summary:{historicalAnchors:seen.size,changedPaths:currentPaths.size,reviewedRevisionReceipts:approved.size,behavioralAcceptanceGranted:false,readyToMerge:false,readyToDeploy:false}};
}

// A later restoration is not a change to the frozen historical audit. Verify
// both reachable Git endpoints, current bytes and the staged blob independently.
// This records source continuity only; rebuilt-image acceptance remains pending.
export function createContractRestorationResolver({record,plan,readFile,readIndex,readGit}){
 ensure(record?.schemaVersion==='agent-public-contract-restoration-v1'&&record.source===plan.source,'CONTRACT_RESTORATION_BASELINE_CHANGED');
 ensure(record.readyToMerge===false&&record.readyToDeploy===false&&record.finalImagesRequireRebuild===true,'CONTRACT_RESTORATION_CANNOT_GRANT_RELEASE');
 ensure(Array.isArray(record.files)&&JSON.stringify(record.files.map(r=>r.path))===JSON.stringify(restoredContractPaths),'CONTRACT_RESTORATION_SCOPE_CHANGED');
 const targets=new Map();
 for(const row of record.files){
  const source=readGit(plan.source+':'+row.path),previous=readGit(plan.main+':'+row.path),current=readFile(row.path),staged=readIndex(row.path);
  ensure(source.blob===row.sourceBlob&&sourceLfSha256(source.bytes)===row.sourceLfSha256&&row.sourceLfSha256===row.currentLfSha256,'CONTRACT_RESTORATION_SOURCE_CHANGED');
  ensure(sourceLfSha256(previous.bytes)===row.previousLfSha256&&row.previousLfSha256!==row.currentLfSha256,'CONTRACT_RESTORATION_PRIOR_CHANGED');
  ensure(staged.blob===source.blob&&sourceLfSha256(staged.bytes)===row.currentLfSha256&&sourceLfSha256(current)===row.currentLfSha256,'CONTRACT_RESTORATION_INDEX_OR_SOURCE_CHANGED');
  targets.set(row.path,row);
 }
 return {resolve(p,prior){const row=targets.get(p);if(!row)return prior;ensure(prior===row.previousLfSha256||prior===row.currentLfSha256,'UNREVIEWED_CONTRACT_RESTORATION:'+p);return row.currentLfSha256;},summary:{restoredContractPaths:targets.size,behavioralAcceptanceGranted:false,readyToMerge:false,readyToDeploy:false}};
}

export function readSourceRevisionRegistry({root,plan,index,git}){
 const manifestBytes=fs.readFileSync(path.join(root,SOURCE_REVISION_REGISTRY_FILE)),registry=JSON.parse(manifestBytes),files=new Map(),staged=new Map();
 const readFile=p=>{if(!files.has(p))files.set(p,fs.readFileSync(path.join(root,p)));return files.get(p);};
 const readIndex=p=>{ensure(index.has(p),'REVISION_INDEX_PATH_REQUIRED:'+p);if(!staged.has(p))staged.set(p,{blob:index.get(p),bytes:Buffer.from(git('show',':'+p))});return staged.get(p);};
 ensure(sourceLfSha256(readIndex(SOURCE_REVISION_REGISTRY_FILE).bytes)===sourceLfSha256(manifestBytes),'REVISION_REGISTRY_INDEX_CHANGED');
 const historical=createSourceRevisionResolver({registry,plan,readFile,readIndex});
 const restorationBytes=readFile(CONTRACT_RESTORATION_FILE);
 ensure(sourceLfSha256(readIndex(CONTRACT_RESTORATION_FILE).bytes)===sourceLfSha256(restorationBytes),'CONTRACT_RESTORATION_RECEIPT_INDEX_CHANGED');
 const restoration=createContractRestorationResolver({record:JSON.parse(restorationBytes),plan,readFile,readIndex,readGit:ref=>({blob:git('rev-parse',ref).trim(),bytes:Buffer.from(git('show',ref))})});
 historical.verifiedReceiptFiles.add(CONTRACT_RESTORATION_FILE);
 return {...historical,resolve:(p,prior)=>restoration.resolve(p,historical.resolve(p,prior)),summary:{...historical.summary,...restoration.summary}};
}
