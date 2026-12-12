// Historical source snapshots are data only. This module never imports them or
// grants runtime/deployment approval from a source hash match.
import {createHash} from 'node:crypto';

export const HISTORICAL_REVISIONS_FILE='docs/releases/agent-public-historical-source-revisions-20261208.json';
const digest=value=>createHash('sha256').update(value).digest('hex');
export const sourceLfSha256=value=>digest(value.toString().replace(/\r\n?/g,'\n'));
const gitBlob=value=>{const bytes=Buffer.from(value);return createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');};
const requireThat=(condition,code)=>{if(!condition)throw Error(code);};
const sourcePath=p=>typeof p==='string'&&/^(?:apps\/api\/src|scripts|tests\/platform)\/[a-z0-9-]+(?:\.test)?\.(?:mjs|cjs)$/.test(p);
const receiptPath=p=>typeof p==='string'&&/^docs\/releases\/[a-z0-9-]+\.json$/.test(p);
const hash=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);

export function verifyHistoricalSourceRevisions({manifest,readFile,readIndex}){
 requireThat(manifest?.schemaVersion==='agent-public-historical-source-revisions-v1','HISTORICAL_REVISION_FORMAT_REQUIRED');
 requireThat(manifest.readyToMerge===false&&manifest.readyToDeploy===false&&manifest.historicalCodeExecuted===false,'SOURCE_REVIEW_CANNOT_GRANT_RELEASE');
 requireThat(receiptPath(manifest.baselineAudit?.path)&&hash(manifest.baselineAudit.lfSha256),'HISTORICAL_BASELINE_BINDING_REQUIRED');
 const auditBytes=readFile(manifest.baselineAudit.path);
 requireThat(sourceLfSha256(auditBytes)===manifest.baselineAudit.lfSha256,'HISTORICAL_BASELINE_CHANGED');
 const audit=JSON.parse(auditBytes),missing=audit.mismatches.filter(r=>r.recordedPathExists===false);
 requireThat(audit.schemaVersion==='agent-public-source-revision-audit-v1'&&missing.length===15&&audit.missingChainCount===15,'HISTORICAL_BASELINE_SCOPE_CHANGED');
 const expected=new Map(missing.map(r=>[r.path+'\0'+r.hash,r])),seen=new Set(),bindings=new Map(),sources=new Map();
 requireThat(Array.isArray(manifest.revisions)&&manifest.revisions.length===expected.size,'HISTORICAL_REVISION_SCOPE_CHANGED');
 for(const r of manifest.revisions){
  requireThat(sourcePath(r.path)&&hash(r.previousLfSha256)&&hash(r.lfSha256)&&r.previousLfSha256!==r.lfSha256,'HISTORICAL_SOURCE_PATH_OR_HASH_INVALID');
  const key=r.path+'\0'+r.previousLfSha256,prior=expected.get(key);
  requireThat(prior&&!seen.has(key),'HISTORICAL_REVISION_UNKNOWN_OR_DUPLICATE');seen.add(key);
  requireThat(r.lfSha256===prior.currentLfSha256,'HISTORICAL_TARGET_NOT_REVIEWED');
  requireThat(typeof r.previousSourceLf==='string'&&!r.previousSourceLf.includes('\r')&&Buffer.byteLength(r.previousSourceLf)<128*1024,'HISTORICAL_SOURCE_SNAPSHOT_REQUIRED');
  requireThat(sourceLfSha256(r.previousSourceLf)===r.previousLfSha256&&gitBlob(r.previousSourceLf)===r.previousGitBlob,'HISTORICAL_SOURCE_SNAPSHOT_CHANGED');
  const current=readFile(r.path),index=readIndex(r.path);
  requireThat(sourceLfSha256(current)===r.lfSha256&&sourceLfSha256(index.bytes)===r.lfSha256&&index.blob===r.currentGitBlob&&gitBlob(index.bytes)===index.blob,'HISTORICAL_CURRENT_SOURCE_OR_INDEX_CHANGED');
  requireThat(typeof r.review==='string'&&r.review.trim().length>=40,'HISTORICAL_DIFF_REVIEW_REQUIRED');
  requireThat(Array.isArray(r.currentSourceBindings)&&r.currentSourceBindings.length>0,'HISTORICAL_CURRENT_PROOF_REQUIRED');
  for(const binding of r.currentSourceBindings){
   requireThat(receiptPath(binding.path)&&hash(binding.lfSha256)&&typeof binding.result==='string'&&/^[A-Z0-9_]+$/.test(binding.result)&&/^[A-Za-z][A-Za-z0-9]*$/.test(binding.field),'HISTORICAL_PROOF_BINDING_INVALID');
   const bytes=readFile(binding.path);requireThat(sourceLfSha256(bytes)===binding.lfSha256,'HISTORICAL_PROOF_CHANGED');
   const value=JSON.parse(bytes);requireThat(value.result===binding.result&&value[binding.field]?.[r.path]===r.lfSha256,'HISTORICAL_PROOF_SOURCE_MISMATCH');
   bindings.set(binding.path,binding.lfSha256);
  }
  sources.set(r.path,r.lfSha256);
 }
 requireThat(seen.size===expected.size&&sources.size===7,'HISTORICAL_REVISION_INCOMPLETE');
 return {result:'PUBLIC_HISTORICAL_SOURCE_REVISIONS_VERIFIED',historicalAnchors:seen.size,currentSourcePaths:sources.size,currentReceiptBindings:bindings.size,historicalCodeExecuted:false,sourceSnapshotsPortable:true,behavioralTestsExecutedByThisCheck:false,wholeCandidateAccepted:false,readyToMerge:false,readyToDeploy:false};
}
