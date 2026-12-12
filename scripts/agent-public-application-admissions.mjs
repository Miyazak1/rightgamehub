// Exact application/schema file admission. Admission binds provenance and the
// existing component proof scopes; it does not grant execution or release.
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import {sourceLfSha256} from './agent-public-historical-source-revisions.mjs';
export const APPLICATION_ADMISSIONS_FILE='docs/releases/agent-public-application-admissions-20261208.json';
const policy={
 'apps/api/common-schema/check-equivalence-contract.json':['schema-recovery','new-public-file'],
 'apps/api/common-schema/units/common-0093-restore-identity.sql':['schema-recovery','new-public-file'],
 'apps/api/src/agent-common-check-equivalence.mjs':['schema-recovery','new-public-file'],
 'apps/api/src/agent-common-restore-identity.mjs':['schema-recovery','new-public-file'],
 'shared/publication-fence.mjs':['publication-fence','new-public-file'],
 'apps/api/src/agent-public-outbox-window.mjs':['publication-fence','new-public-file'],
 'apps/qq-channel/src/startup-window.mjs':['publication-fence','new-public-file'],
 'apps/api/src/database.mjs':['publication-fence','reviewed-source-revision'],
 'apps/qq-channel/src/control-schema.sql':['qq-runtime-resources','unchanged-source'],
 'apps/qq-channel/src/schema.sql':['qq-runtime-resources','unchanged-source'],
 'apps/api/src/agent-blog-private-canary-runtime.mjs':['public-runtime-compat','reviewed-public-subset'],
 'apps/api/src/agent-blog-public-runtime-compat.mjs':['public-runtime-compat','reviewed-public-subset'],
 'apps/api/src/agent-runtime-read-service.mjs':['public-runtime-compat','reviewed-public-subset'],
 'apps/api/src/agent-blog-private-canary-supervisor.mjs':['public-runtime-compat','unchanged-source'],
 'apps/api/src/agent-blog-public-resume-cli.mjs':['public-runtime-compat','unchanged-source'],
 'apps/api/src/agent-blog-public-resume.mjs':['public-runtime-compat','unchanged-source'],
 'apps/api/src/agent-blog-public-runtime-manual-run-cli.mjs':['public-runtime-compat','unchanged-source'],
 'apps/api/src/agent-blog-public-runtime-preflight-cli.mjs':['public-runtime-compat','unchanged-source'],
 'apps/api/src/agent-blog-public-schedule-cycle.mjs':['public-runtime-compat','unchanged-source'],
 'apps/api/src/agent-blog-public-schedule-worker-cli.mjs':['public-runtime-compat','reviewed-source-revision'],
};
const heldPaths=['apps/api/src/agent-blog-private-canary-runtime.mjs','apps/api/src/agent-blog-public-runtime-compat.mjs'];
const evidenceResults={
 'agent-public-restored-contract-acceptance-20261205':'LOCAL_PUBLIC_RESTORED_CHECK_COMPARISON_COMPONENT_ACCEPTED',
 'agent-public-restore-identity-acceptance-20261206':'PUBLIC_RESTORE_IDENTITY_COMPONENT_ACCEPTED_HOST_INTEGRATION_PENDING',
 'agent-public-publication-fence-acceptance-20261204':'LOCAL_PUBLIC_PUBLICATION_FENCE_COMPONENT_ACCEPTED',
 'agent-public-current-qq-restore-acceptance-20261207':'CURRENT_PUBLIC_QQ_FULL_RESTORE_ACCEPTED',
 'agent-public-compatibility-qa-revisions-acceptance-20261208':'PUBLIC_COMPATIBILITY_QA_REVISIONS_LOCAL_ACCEPTED',
};
const ensure=(ok,code)=>{if(!ok)throw Error(code);},hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
const blob=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
const at=(v,trail)=>{ensure(Array.isArray(trail)&&trail.length,'APPLICATION_ADMISSION_LOCATION_REQUIRED');for(const k of trail){ensure(typeof k==='string'&&k!=='__proto__'&&k!=='constructor'&&v&&Object.hasOwn(v,k),'APPLICATION_ADMISSION_LOCATION_CHANGED');v=v[k];}return v;};

export function validateApplicationAdmissions({manifest,plan,readFile,readIndex,readSource,mainBlob,paperBoundary}){
 ensure(manifest?.schemaVersion==='agent-public-application-admissions-v1'&&manifest.main===plan.main&&manifest.source===plan.source,'APPLICATION_ADMISSION_BASELINE_CHANGED');
 ensure(manifest.readyToMerge===false&&manifest.readyToDeploy===false&&manifest.executionAuthorized===false&&manifest.fullRegressionAccepted===false,'APPLICATION_ADMISSION_CANNOT_GRANT_RELEASE');
 ensure(typeof paperBoundary==='function','APPLICATION_ADMISSION_BOUNDARY_REQUIRED');
 const docs=new Map(),receiptFiles=new Set(),files=new Map(),held=new Set();
 function document(b){
  ensure(b&&/^docs\/releases\/[a-z0-9-]+\.json$/.test(b.path)&&hash(b.lfSha256),'APPLICATION_ADMISSION_DOCUMENT_INVALID');
  if(docs.has(b.path)){ensure(docs.get(b.path).hash===b.lfSha256,'APPLICATION_ADMISSION_DOCUMENT_CONFLICT');return docs.get(b.path).value;}
  const bytes=readFile(b.path),index=readIndex(b.path);ensure(sourceLfSha256(bytes)===b.lfSha256&&sourceLfSha256(index.bytes)===b.lfSha256,'APPLICATION_ADMISSION_DOCUMENT_OR_INDEX_CHANGED');
  const value=JSON.parse(bytes);docs.set(b.path,{hash:b.lfSha256,value});receiptFiles.add(b.path);return value;
 }
 ensure(Array.isArray(manifest.evidence)&&manifest.evidence.length===5,'APPLICATION_ADMISSION_EVIDENCE_SCOPE_CHANGED');
 const evidence=new Map();for(const b of manifest.evidence){const name=b.path?.split('/').at(-1)?.replace(/\.json$/,''),expected=evidenceResults[name];ensure(expected&&!evidence.has(name),'APPLICATION_ADMISSION_EVIDENCE_UNKNOWN_OR_DUPLICATE');const value=document(b),limits=name==='agent-public-publication-fence-acceptance-20261204'?value.limits:value;ensure(value.result===expected&&limits?.readyToMerge===false&&limits?.readyToDeploy===false,'APPLICATION_ADMISSION_EVIDENCE_RESULT_CHANGED');evidence.set(name,value);}
 const comparison=evidence.get('agent-public-restored-contract-acceptance-20261205');ensure(comparison.units.tests===6&&comparison.units.pass===6&&comparison.units.fail===0&&comparison.proof.records.length===2&&comparison.proof.records.map(r=>r.postgres).sort().join(',')==='16,17'&&comparison.proof.records.every(r=>r.receipt.checks.length===6&&r.receipt.ordinaryDatabaseRole===true&&r.applicationSourceOverlays===false)&&sourceLfSha256(readFile('apps/api/common-schema/catalog-contract.json'))===comparison.originalCatalogContractLfSha256,'APPLICATION_ADMISSION_COMPARISON_SCOPE_CHANGED');
 const identity=evidence.get('agent-public-restore-identity-acceptance-20261206');ensure(identity.identityProtocolVariants===8&&identity.defaultStartupRebinding===false&&identity.originalRowsPreserved===true,'APPLICATION_ADMISSION_RESTORE_IDENTITY_CHANGED');
 const fence=evidence.get('agent-public-publication-fence-acceptance-20261204');ensure(fence.totalPassed===18&&fence.failed===0&&fence.skipped===0&&fence.cancelled===0,'APPLICATION_ADMISSION_FENCE_SCOPE_CHANGED');
 const qq=evidence.get('agent-public-current-qq-restore-acceptance-20261207');ensure(qq.cases.length===2&&qq.cases.map(r=>r.postgres).sort().join(',')==='16,17'&&qq.cases.every(r=>r.tables===9&&r.allCopyDataMatched===true&&r.application.ordinaryDatabaseRole===true&&r.application.policyAndBudgetUnchanged===true&&r.application.loginRevisionRetained===true&&r.application.oldTasksRetried===false)&&qq.externalVolumesCovered===false&&qq.crossDatabaseAtomic===false,'APPLICATION_ADMISSION_QQ_RESTORE_SCOPE_CHANGED');
 const qa=evidence.get('agent-public-compatibility-qa-revisions-acceptance-20261208');ensure(qa.checks===146&&qa.passingGroups.length===12&&qa.postgresVariants.slice().sort().join(',')==='16,17'&&qa.historicalCaseNamesRetained===true&&qa.testsSkipped===false&&qa.scope.applicationSourceOverlays===false&&qa.scope.completePublicRegressionPassed===false&&qa.oldTasksRetried===false&&qa.onlineTouched===false,'APPLICATION_ADMISSION_COMPATIBILITY_SCOPE_CHANGED');
 ensure(Array.isArray(manifest.files)&&manifest.files.length===Object.keys(policy).length,'APPLICATION_ADMISSION_FILE_SCOPE_CHANGED');
 for(const f of manifest.files){
  const selected=policy[f.path];ensure(selected&&!files.has(f.path)&&selected[0]===f.component&&selected[1]===f.origin?.kind,'APPLICATION_ADMISSION_FILE_UNKNOWN_OR_DUPLICATE');
  ensure(hash(f.lfSha256)&&typeof f.review==='string'&&f.review.length>=40,'APPLICATION_ADMISSION_REVIEW_REQUIRED');
  const bytes=readFile(f.path),index=readIndex(f.path);ensure(sourceLfSha256(bytes)===f.lfSha256&&sourceLfSha256(index.bytes)===f.lfSha256&&index.blob===f.indexBlob,'APPLICATION_ADMISSION_SOURCE_OR_INDEX_CHANGED');
  ensure(paperBoundary(f.path,bytes.toString())===null,'APPLICATION_ADMISSION_DOMAIN_BOUNDARY');
  const witness=f.sourceWitness,doc=document(witness);ensure(at(doc,witness.lookup)===f.lfSha256,'APPLICATION_ADMISSION_SOURCE_WITNESS_CHANGED');
  if(witness.sourcePathLookup)ensure(at(doc,witness.sourcePathLookup)===f.path,'APPLICATION_ADMISSION_SOURCE_WITNESS_PATH_CHANGED');else ensure(witness.lookup.at(-1)===f.path,'APPLICATION_ADMISSION_SOURCE_WITNESS_PATH_REQUIRED');
  const source=readSource(f.path);
  if(f.origin.kind==='new-public-file')ensure(source===null&&!mainBlob(f.path)&&!plan.selected.some(r=>r.path===f.path)&&!plan.held.some(r=>r.path===f.path),'APPLICATION_ADMISSION_NEW_FILE_HAS_PRIOR_SOURCE');
  else{
   ensure(source&&source.blob===f.origin.sourceBlob&&blob(source.bytes)===source.blob&&sourceLfSha256(source.bytes)===f.origin.sourceLfSha256,'APPLICATION_ADMISSION_FIXED_SOURCE_CHANGED');
   if(f.origin.kind==='unchanged-source')ensure(f.indexBlob===source.blob&&f.lfSha256===f.origin.sourceLfSha256,'APPLICATION_ADMISSION_UNCHANGED_SOURCE_MODIFIED');
   else ensure(f.lfSha256!==f.origin.sourceLfSha256,'APPLICATION_ADMISSION_REVISION_REQUIRED');
  }
  const prior=plan.held.find(r=>r.path===f.path);
  if(prior){ensure(heldPaths.includes(f.path)&&f.origin.kind==='reviewed-public-subset'&&prior.decision==='hold-shared-paper-wiring','APPLICATION_ADMISSION_HELD_SCOPE_CHANGED');held.add(f.path);}
  files.set(f.path,f.lfSha256);
 }
 ensure(JSON.stringify([...held].sort())===JSON.stringify([...heldPaths].sort())&&JSON.stringify([...manifest.reviewedHeldPublicReplacements].sort())===JSON.stringify([...heldPaths].sort()),'APPLICATION_ADMISSION_HELD_REPLACEMENTS_REQUIRED');
 return{files,receiptFiles,reviewedHeldPublicReplacements:held,summary:{applicationAndSchemaFiles:files.size,components:4,reviewedHeldReplacements:held.size,fullRegressionAccepted:false,executionAuthorized:false,readyToMerge:false,readyToDeploy:false}};
}

export function readApplicationAdmissions({root,plan,index,base,git,paperBoundary}){
 const current=new Map(),staged=new Map(),sources=new Map(),sourceTree=new Map(git('ls-tree','-r','-z',plan.source).split('\0').filter(Boolean).map(s=>{const m=s.match(/^\d+ \w+ ([a-f0-9]+)\t([\s\S]+)$/);ensure(m,'APPLICATION_ADMISSION_SOURCE_TREE_INVALID');return[m[2],m[1]];}));
 const readFile=p=>{if(!current.has(p))current.set(p,fs.readFileSync(path.join(root,p)));return current.get(p);},readIndex=p=>{ensure(index.has(p),'APPLICATION_ADMISSION_INDEX_REQUIRED:'+p);if(!staged.has(p))staged.set(p,{blob:index.get(p),bytes:Buffer.from(git('show',':'+p))});return staged.get(p);};
 const bytes=readFile(APPLICATION_ADMISSIONS_FILE);ensure(sourceLfSha256(readIndex(APPLICATION_ADMISSIONS_FILE).bytes)===sourceLfSha256(bytes),'APPLICATION_ADMISSION_MANIFEST_INDEX_CHANGED');
 const readSource=p=>{if(!sourceTree.has(p))return null;if(!sources.has(p))sources.set(p,{blob:sourceTree.get(p),bytes:Buffer.from(git('show',plan.source+':'+p))});return sources.get(p);};
 return validateApplicationAdmissions({manifest:JSON.parse(bytes),plan,readFile,readIndex,readSource,mainBlob:p=>base.get(p),paperBoundary});
}
