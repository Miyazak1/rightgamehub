import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
import {parseCommonLineageDesign,previewCommonLineage} from '../../scripts/agent-common-lineage-plan.mjs';
const root=path.resolve(import.meta.dirname,'../..'),designText=fs.readFileSync(path.join(root,'docs/releases/agent-common-lineage-design-20261204.json'),'utf8'),design=parseCommonLineageDesign(designText),clone=x=>structuredClone(x);
const rows=profile=>clone(design.profileRecognition[profile].expected??[]),preview=legacyRows=>previewCommonLineage({designText,legacyRows});
for(const profile of ['empty','main69','legacy169'])test(profile+' is recognized only as a non-executable review plan',()=>{
 const input=rows(profile),before=JSON.stringify(input),result=preview(input);
 assert.equal(result.profile,profile);assert.equal(result.legacyRowsVerified,input.length);assert.equal(result.newStreamUnitsPlanned,profile==='legacy169'?0:90);
 assert.equal(result.legacyLedgerWrites,0);assert.equal(result.streamLedgerWrites,0);assert.deepEqual(result.sqlStatements,[]);
 assert.equal(result.commonContractVerified,false);assert.equal(result.executable,false);assert.equal(result.readyToDeploy,false);assert.equal(result.readyToMerge,false);
 assert.deepEqual(result.unresolvedUnits,['common-0076']);assert.equal(JSON.stringify(input),before);assert(Object.isFrozen(result));
});
test('input order does not mutate the caller or change a verified profile',()=>{
 const input=rows('legacy169').reverse(),before=JSON.stringify(input);assert.equal(preview(input).legacySnapshotSha256,preview(rows('legacy169')).legacySnapshotSha256);assert.equal(JSON.stringify(input),before);
});
test('partial, old unsupported and future profiles are refused without filling gaps',()=>{
 for(const n of [1,68,70,144,158,166,167,168,170]){const input=rows('legacy169').slice(0,n);if(n===170)input.push({version:'0170',checksum_sha256:'0'.repeat(64)});assert.throws(()=>preview(input),/COMMON_LEGACY_PROFILE_UNSUPPORTED/);}
});
test('an altered checksum, substituted version and duplicate record cannot become an adoption',()=>{
 for(const change of [r=>r[144].checksum_sha256='0'.repeat(64),r=>r[0].version='0999',r=>r[1]=clone(r[0])]){const input=rows('legacy169');change(input);assert.throws(()=>preview(input),/COMMON_LEGACY_(?:CHECKSUM_MISMATCH|ROW_INVALID)/);}
});
test('malformed values and caller execution/approval knobs are refused',()=>{
 for(const change of [r=>r[0].extra=true,r=>r[0].version=1,r=>r[0].checksum_sha256='invalid']){const input=rows('main69');change(input);assert.throws(()=>preview(input),/COMMON_LEGACY_ROW_INVALID/);}
 for(const key of ['execute','force','ready','pool','sql'])assert.throws(()=>previewCommonLineage({designText,legacyRows:[],[key]:true}),/COMMON_PREVIEW_INPUT_INVALID/);
});
test('the design is digest-pinned while CRLF transport is harmless',()=>{
 assert.equal(parseCommonLineageDesign(designText.replace(/\r?\n/g,'\r\n')).commonStream.id,'agent-common-v1');
 assert.throws(()=>parseCommonLineageDesign(designText.replace('"executionEnabled": false','"executionEnabled": true')),/COMMON_DESIGN_DIGEST_MISMATCH/);
});
test('89 reused payloads still match existing candidate SQL; excluded SQL is not packaged as executable units',()=>{
 let reused=0;
 for(const unit of design.commonStream.units){
  if(unit.sourcePath){const sql=fs.readFileSync(path.join(root,unit.sourcePath),'utf8').replace(/\r\n?/g,'\n');assert.equal(createHash('sha256').update(sql).digest('hex'),unit.payloadSha256);assert(!design.excludedExecutableVersions.includes(unit.sourceVersion));reused++;}
  else{assert.equal(unit.sourceVersion,'0152');assert.equal(unit.payloadSha256,null);assert.equal(unit.kind,'common-extraction-required');}
 }
 assert.equal(reused,89);assert.equal(design.commonStream.units.length,90);assert.equal(design.legacyLedger.writesAllowed,false);
});
test('the 0069 anchor matches the actual unchanged baseline, and the design carries no executable DDL',()=>{
 const directory=path.join(root,'apps/api/migrations'),files=fs.readdirSync(directory).filter(n=>/^\d{4}_.*\.sql$/.test(n)&&Number(n.slice(0,4))<=69).sort();
 assert.equal(files.length,69);
 for(const [i,file]of files.entries()){const sql=fs.readFileSync(path.join(directory,file),'utf8').replace(/\r\n?/g,'\n');assert.equal(createHash('sha256').update(sql).digest('hex'),design.profileRecognition.main69.expected[i].checksum_sha256);}
 assert.doesNotMatch(designText,/CREATE\s+(?:TABLE|FUNCTION|TRIGGER)|INSERT\s+INTO|UPDATE\s+schema_migrations/i);
});
