// Reviewed source selection only. No index mutation, cleanup or deployment.
// Each disposition needs an exact source binding and an explicit policy here;
// this is not a path-pattern exemption for failed tests or product features.
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
export const CANDIDATE_DISPOSITIONS_FILE='docs/releases/agent-public-candidate-dispositions-20261208.json';
const artifact='scripts/package-qq-native-reception-recovery.mjs',sourceBlob='5923091d7b1a24a685c6aa9c9be25723c001f150',legacyEntry='scripts/recover-qq-native-reception-once.mjs',evidenceFile='docs/releases/agent-public-manual-receive-recovery-acceptance-20261208.json';
const fail=code=>{throw Object.assign(Error(code),{code});},sha=text=>createHash('sha256').update(text).digest('hex'),normalize=text=>text.replace(/\r\n?/g,'\n'),lf=text=>sha(normalize(text));
export function validateCandidateDispositions({plan,manifest,index,base,readSource,readCurrent,readIndex,readLocal}){
 if(!manifest)return {paths:new Set(),selected:plan.selected,originalDecisions:plan.selected.length,dispositions:[]};
 if(manifest.schemaVersion!=='agent-public-candidate-dispositions-v1'||manifest.main!==plan.main||manifest.source!==plan.source||manifest.originalSelectedCount!==plan.selected.length||!Array.isArray(manifest.entries)||manifest.entries.length!==1)fail('CANDIDATE_DISPOSITION_BASELINE_INVALID');
 const entry=manifest.entries[0],original=plan.selected.find(p=>p.path===artifact);
 if(entry.path!==artifact||entry.sourceBlob!==sourceBlob||original?.sourceBlob!==sourceBlob||entry.action!=='retain-local-history-only'||entry.incidentDate!=='2026-11-25'||entry.legacyEntry!==legacyEntry||entry.evidence?.path!==evidenceFile||base.has(artifact)||index.has(artifact))fail('CANDIDATE_DISPOSITION_EXACT_ARTIFACT_REQUIRED');
 const source=readSource(artifact),legacy=readSource(legacyEntry),blob=createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');
 if(blob!==sourceBlob||lf(source)!==entry.sourceLfSha256||lf(legacy)!==entry.legacyEntryLfSha256||!legacy.includes("toISOString().slice(0,10)!=='2026-11-25')fail('REVIEWED_INCIDENT_DATE_EXPIRED')"))fail('CANDIDATE_DISPOSITION_SOURCE_CHANGED');
 const local=readLocal(artifact);if(local!==null&&lf(local)!==entry.sourceLfSha256)fail('CANDIDATE_DISPOSITION_LOCAL_ARTIFACT_CHANGED');
 const text=readCurrent(evidenceFile);if(lf(text)!==entry.evidence.lfSha256||normalize(readIndex(evidenceFile))!==normalize(text))fail('CANDIDATE_DISPOSITION_EVIDENCE_CHANGED');
 const proof=JSON.parse(text),module='scripts/agent-public-manual-receive-recovery.mjs',test='tests/platform/qq-native-reception-recovery.test.mjs';
 if(proof.result!=='PUBLIC_MANUAL_RECEIVE_RECOVERY_CONTRACT_LOCAL_ACCEPTED'||proof.source?.commit!==plan.source||proof.source.path!==legacyEntry||proof.source.lfSha256!==entry.legacyEntryLfSha256||proof.extraction?.length!==2||proof.extraction.some(r=>!r.exactTextEqual||r.sourceDeclarationLfSha256!==r.publicDeclarationLfSha256)||proof.extraction.map(r=>r.name).sort().join(',')!=='manualReceiveRecoverySequence,reserveManualReceiveRecovery'||proof.historicalTest?.path!==test||!proof.historicalTest.testNamesAndAllFiveBodiesUnchanged||!proof.historicalTest.onlyImportRetargeted||proof.units?.tests!==7||proof.units.pass!==7||proof.units.fail!==0||proof.units.skipped!==0||proof.units.cancelled!==0||!proof.isolated?.sameContainerImageAndVolume||!proof.isolated.singleStopAndStart||!proof.isolated.warmAndColdArchivesFullyRead||!proof.isolated.existingContainersUnchanged||!proof.isolated.testResourcesRemoved||proof.limits?.dailyRestarts!==2||proof.limits.cooldownMilliseconds!==900000||proof.limits.attemptHistoryReset!==false||proof.limits.automaticPolicyChanged!==false||proof.boundaries?.realNativeGatewayOrLoginTested!==false||proof.onlineTouched!==false||proof.existingServicesRestarted!==false||proof.oldTasksRetried!==false)fail('CANDIDATE_DISPOSITION_PUBLIC_REPLACEMENT_REQUIRED');
 const files=proof.implementationAndVerificationLfSha256;
 const expected=[module,'apps/qq-channel/src/recovery-policy.mjs',test,'tests/platform/agent-public-manual-receive-recovery.test.mjs','scripts/verify-qq-native-recovery-isolated.mjs'];
 if(!files||Object.keys(files).sort().join(',')!==expected.sort().join(','))fail('CANDIDATE_DISPOSITION_REPLACEMENT_SCOPE_INVALID');
 if(normalize(readSource(test)).replace('../../scripts/recover-qq-native-reception-once.mjs','../../scripts/agent-public-manual-receive-recovery.mjs')!==normalize(readCurrent(test)))fail('CANDIDATE_DISPOSITION_HISTORICAL_TEST_CHANGED');
 for(const [p,hash]of Object.entries(files))if(!index.has(p)||lf(readCurrent(p))!==hash||lf(readIndex(p))!==hash)fail('CANDIDATE_DISPOSITION_REPLACEMENT_CHANGED');
 const paths=new Set([artifact]);return {paths,selected:plan.selected.filter(p=>!paths.has(p.path)),originalDecisions:plan.selected.length,dispositions:[{path:artifact,sourceBlob,localArtifactRetained:local!==null,incidentDate:entry.incidentDate,evidence:evidenceFile}]};
}
export function readCandidateDispositions({root,plan,index,base,git}){
 const file=path.join(root,CANDIDATE_DISPOSITIONS_FILE),manifest=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
 if(manifest&&normalize(git('show',':'+CANDIDATE_DISPOSITIONS_FILE))!==normalize(fs.readFileSync(file,'utf8')))fail('CANDIDATE_DISPOSITION_INDEX_MISMATCH');
 return validateCandidateDispositions({plan,manifest,index,base,readSource:p=>git('show',plan.source+':'+p),readCurrent:p=>fs.readFileSync(path.join(root,p),'utf8'),readIndex:p=>git('show',':'+p),readLocal:p=>fs.existsSync(path.join(root,p))?fs.readFileSync(path.join(root,p),'utf8'):null});
}
