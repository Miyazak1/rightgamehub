// Exact original-selection revisions. Source review grants no host execution.
import fs from 'node:fs';import path from 'node:path';import{createHash}from'node:crypto';
import{sourceLfSha256}from'./agent-public-historical-source-revisions.mjs';
export const SELECTED_REVISIONS_FILE='docs/releases/agent-public-selected-revisions-20261208.json';
export const selectedRevisionPaths=Object.freeze([
 'apps/qq-channel/src/cli.mjs','apps/qq-channel/src/repository.mjs',
 'scripts/agent-database-restore-drill.mjs','scripts/agent-recovery-drill-common.mjs','scripts/generate-agent-cutover-files.mjs','scripts/verify-agent-database-restore-local.mjs','scripts/verify-napcat-mode-compose-local.mjs','scripts/verify-qq-native-recovery-isolated.mjs',
 'tests/platform/agent-context-v2-db.test.cjs','tests/platform/agent-memory-lifecycle-db.test.cjs','tests/platform/agent-memory-migration-db.test.cjs','tests/platform/agent-original-image-export.test.mjs','tests/platform/agent-plugin-runtime.test.mjs','tests/platform/agent-production-entry.test.mjs','tests/platform/agent-recovery-drill.test.mjs','tests/platform/agent-release-backup.test.mjs','tests/platform/agent-restore-completion.test.mjs','tests/platform/agent-restore-mismatch-readonly.test.mjs','tests/platform/agent-shared-release-db.test.cjs','tests/platform/napcat-process-mode.test.mjs','tests/platform/qq-native-reception-recovery.test.mjs','tests/platform/qq-observation-deadline.test.mjs','tests/platform/support/researcher-qa-db.cjs','tests/platform/three-live-backups.test.mjs'
 ,'tests/platform/authorized-agent-upgrade.test.mjs','tests/platform/github-search-online-update.test.mjs','tests/platform/qq-auth-recovery-sequence.test.mjs','tests/platform/github-search-online-sql-db.test.cjs','tests/platform/qq-independent-release-db.test.cjs','tests/platform/qq-observation-release-db.test.cjs','tests/platform/qq-banter-pipeline-db.test.cjs'
 ,'tests/platform/qq-websocket-outbox-db.test.mjs'
 ,'tests/platform/scheduler-compat-switch.test.mjs','tests/platform/outbox-window-proof.test.mjs','tests/platform/qq-observation-release.test.mjs','tests/platform/final-audit-diagnostic.test.mjs','tests/platform/agent-production-release.test.mjs','tests/platform/agent-shared-release.test.mjs','tests/platform/qq-websocket-window-readonly.test.mjs','tests/platform/qq-websocket-outbox-readonly.test.mjs','tests/platform/agent-shared-release-compose-context.test.mjs'
 ,"tests/platform/github-search-scopes-release.test.mjs","tests/platform/qq-group-worker-release.test.mjs","tests/platform/qq-plugin-stability.test.mjs","tests/platform/qq-independent-release.test.mjs"
 ,"scripts/build-github-plan-format-release.mjs","scripts/build-qq-group-ready-release.mjs"
 ,'scripts/qq-websocket-window-readonly.mjs','scripts/qq-websocket-outbox-readonly.mjs'
 ,'scripts/build-napcat-mode-readonly-command.mjs','scripts/verify-napcat-multiprocess-isolated.mjs'
 ,'scripts/diagnose-final-audit-readonly.mjs','scripts/verify-final-audit-sql-local.mjs','scripts/verify-scheduler-switch-sql-local.mjs'
 ,'scripts/verify-qq-ws-compose-local.mjs'
 ,'scripts/package-qq-observation-release.mjs'
 ,'scripts/build-napcat-mode-repair-command.mjs'
 ,'scripts/verify-qq-ws-operations-local.mjs','scripts/package-qq-websocket-release.mjs'
 ,'scripts/build-corrected-scheduler-command.mjs','scripts/package-scheduler-switch-handoff.mjs','scripts/verify-scheduler-compat-switch-local.mjs'
 ,'scripts/build-qq-auth-recovery-command.mjs','scripts/package-qq-group-ready-release.mjs','scripts/verify-qq-group-worker-switch-local.mjs','scripts/verify-qq-group-readiness-local.mjs'
 ,'scripts/package-github-search-update.mjs','scripts/package-github-plan-format-release.mjs','scripts/verify-github-search-image-switch-local.mjs','scripts/verify-github-search-local.mjs'
 ,'scripts/agent-production-entry-release-plan.mjs','scripts/agent-shared-entry-release-plan.mjs'
 ,'scripts/package-qq-independent-release.mjs'
 ,'scripts/audit-generated-agent-files.mjs','scripts/build-agent-staging-bundle.mjs','scripts/stage-agent-release.mjs','scripts/verify-agent-cutover-local.mjs'
 ,'scripts/build-authorized-upgrade-command.mjs'
]);
const ensure=(b,c)=>{if(!b)throw Error(c);},hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h),sha=s=>createHash('sha256').update(s).digest('hex'),blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const lookup=(v,keys)=>{ensure(Array.isArray(keys)&&keys.length,'SELECTED_WITNESS_LOCATION_REQUIRED');for(const k of keys){ensure(typeof k==='string'&&!['__proto__','constructor'].includes(k)&&v&&Object.hasOwn(v,k),'SELECTED_WITNESS_LOCATION_CHANGED');v=v[k];}return v;};
export function validateSelectedRevisions({manifest,plan,readFile,readIndex,readSource,paperBoundary}){
 ensure(manifest?.schemaVersion==='agent-public-selected-revisions-v1'&&manifest.main===plan.main&&manifest.source===plan.source,'SELECTED_REVISION_BASELINE_CHANGED');
 ensure(manifest.executionAuthorized===false&&manifest.fullRegressionAccepted===false&&manifest.readyToMerge===false&&manifest.readyToDeploy===false,'SELECTED_REVISION_NOT_RELEASE_APPROVAL');
 ensure(Array.isArray(manifest.files)&&manifest.files.length===selectedRevisionPaths.length,'SELECTED_REVISION_SCOPE_CHANGED');
 const selected=new Map(plan.selected.map(r=>[r.path,r])),files=new Map(),receiptFiles=new Set();
 for(const r of manifest.files){
  ensure(selectedRevisionPaths.includes(r.path)&&selected.has(r.path)&&!files.has(r.path),'SELECTED_REVISION_PATH_CHANGED');
  ensure(hash(r.sourceLfSha256)&&hash(r.lfSha256)&&hash(r.deltaSha256)&&r.sourceLfSha256!==r.lfSha256&&typeof r.review==='string'&&r.review.length>=60,'SELECTED_REVISION_REVIEW_REQUIRED');
  const original=readSource(r.path),bytes=readFile(r.path),staged=readIndex(r.path);
  ensure(r.sourceBlob===selected.get(r.path).sourceBlob&&original.blob===r.sourceBlob&&blob(original.bytes)===r.sourceBlob&&sourceLfSha256(original.bytes)===r.sourceLfSha256,'SELECTED_ORIGINAL_SOURCE_CHANGED');
  ensure(sourceLfSha256(bytes)===r.lfSha256&&sourceLfSha256(staged.bytes)===r.lfSha256&&staged.blob===r.indexBlob,'SELECTED_CURRENT_OR_INDEX_CHANGED');
  ensure(sha(original.bytes.toString().replace(/\r\n?/g,'\n')+'\0'+bytes.toString().replace(/\r\n?/g,'\n'))===r.deltaSha256,'SELECTED_REVIEWED_DELTA_CHANGED');
  ensure(paperBoundary(r.path,bytes.toString())===null,'SELECTED_DOMAIN_BOUNDARY');
  const w=r.sourceWitness;ensure(w?.scope==='source-bytes-only'&&/^docs\/releases\/agent-public-[a-z0-9.-]+\.json$/.test(w.path)&&hash(w.lfSha256),'SELECTED_SOURCE_WITNESS_REQUIRED');
  const doc=readFile(w.path);ensure(sourceLfSha256(doc)===w.lfSha256&&sourceLfSha256(readIndex(w.path).bytes)===w.lfSha256,'SELECTED_WITNESS_OR_INDEX_CHANGED');
  const value=JSON.parse(doc);ensure(lookup(value,w.lookup)===r.lfSha256,'SELECTED_WITNESS_HASH_CHANGED');
  if(w.sourcePathLookup)ensure(lookup(value,w.sourcePathLookup)===r.path,'SELECTED_WITNESS_PATH_CHANGED');else ensure(w.lookup.at(-1)===r.path,'SELECTED_WITNESS_PATH_REQUIRED');
  files.set(r.path,r.lfSha256);receiptFiles.add(w.path);
 }
 return{files,receiptFiles,summary:{reviewedOriginalSelectionRevisions:files.size,originalSelectionRetained:true,sourceWitnessIsNotBehavioralAcceptance:true,executionAuthorized:false,fullRegressionAccepted:false,readyToMerge:false,readyToDeploy:false}};
}
export function readSelectedRevisions({root,plan,index,git,paperBoundary}){
 const readFile=p=>fs.readFileSync(path.join(root,p)),cache=new Map(),readIndex=p=>{ensure(index.has(p),'SELECTED_INDEX_REQUIRED:'+p);if(!cache.has(p))cache.set(p,{blob:index.get(p),bytes:Buffer.from(git('show',':'+p))});return cache.get(p);};
 const raw=readFile(SELECTED_REVISIONS_FILE);ensure(sourceLfSha256(raw)===sourceLfSha256(readIndex(SELECTED_REVISIONS_FILE).bytes),'SELECTED_MANIFEST_INDEX_CHANGED');
 const readSource=p=>({blob:git('rev-parse',plan.source+':'+p).trim(),bytes:Buffer.from(git('show',plan.source+':'+p))});
 return validateSelectedRevisions({manifest:JSON.parse(raw),plan,readFile,readIndex,readSource,paperBoundary});
}
