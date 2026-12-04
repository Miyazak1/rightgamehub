// Review-only planner. This module has no database, SQL execution, filesystem
// write, provider or runtime entry point. Recognition never grants readiness.
import {createHash} from 'node:crypto';
export const COMMON_LINEAGE_DESIGN_SHA256='e6bc7813e16c0bd5263c0026e45fd2e6d22ea62bd98786a0af3630c024b2e925';
const sha=s=>createHash('sha256').update(s).digest('hex');
const fail=code=>{throw Object.assign(Error(code),{code});};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};
export function parseCommonLineageDesign(text){
 if(typeof text!=='string'||Buffer.byteLength(text)>262144)fail('COMMON_DESIGN_INVALID');
 text=text.replace(/\r\n?/g,'\n');if(sha(text)!==COMMON_LINEAGE_DESIGN_SHA256)fail('COMMON_DESIGN_DIGEST_MISMATCH');
 const d=JSON.parse(text);
 if(d.schemaVersion!=='agent-common-lineage-design-v1'||d.status!=='design-only-not-executable'||d.commonStream.executionEnabled!==false)fail('COMMON_DESIGN_INVALID');
 return freeze(d);
}
export function previewCommonLineage(input){
 if(!input||Object.keys(input).sort().join(',')!=='designText,legacyRows')fail('COMMON_PREVIEW_INPUT_INVALID');
 const design=parseCommonLineageDesign(input.designText),rows=input.legacyRows;
 if(!Array.isArray(rows)||![0,69,169].includes(rows.length))fail('COMMON_LEGACY_PROFILE_UNSUPPORTED');
 const seen=new Set(),snapshot=rows.map(r=>{
  if(!r||Object.keys(r).sort().join(',')!=='checksum_sha256,version'||typeof r.version!=='string'||!/^\d{4}$/.test(r.version)||typeof r.checksum_sha256!=='string'||!/^[a-f0-9]{64}$/.test(r.checksum_sha256)||seen.has(r.version))fail('COMMON_LEGACY_ROW_INVALID');
  seen.add(r.version);return{version:r.version,checksum_sha256:r.checksum_sha256};
 }).sort((a,b)=>a.version.localeCompare(b.version));
 const profile=snapshot.length===0?'empty':snapshot.length===69?'main69':'legacy169',expected=design.profileRecognition[profile].expected??[];
 for(let i=0;i<snapshot.length;i++)if(snapshot[i].version!==expected[i].version||snapshot[i].checksum_sha256!==expected[i].checksum_sha256)fail('COMMON_LEGACY_CHECKSUM_MISMATCH');
 const observationOnly=profile==='legacy169';
 return freeze({schemaVersion:'agent-common-lineage-preview-v1',profile,legacyRowsVerified:snapshot.length,legacySnapshotSha256:sha(JSON.stringify(snapshot)),streamId:design.commonStream.id,
  nextReview:observationOnly?'read-only common schema contract and observed anchor':'base-0069 plus independent common stream',
  baselineMustBeApplied:profile==='empty',newStreamUnitsPlanned:observationOnly?0:design.commonStream.units.length,
  commonContractVerified:false,recognitionIsNotExecution:true,legacyLedgerWrites:0,streamLedgerWrites:0,sqlStatements:[],
  unresolvedUnits:design.commonStream.units.filter(u=>u.kind==='common-extraction-required').map(u=>u.unitId),
  requiredBeforeExecution:[...design.requiredBeforeExecution],executable:false,readyToMerge:false,readyToDeploy:false});
}
