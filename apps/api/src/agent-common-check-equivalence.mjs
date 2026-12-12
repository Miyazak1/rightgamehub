// Only named table CHECK conjunction grouping may differ after pg_restore.
// Raw reference groups remain bound to the original signed catalog. No row,
// ACL, type, index, trigger, policy, literal or operand ordering is ignored.
import {canonical,catalogSha} from './agent-common-schema-catalog.mjs';
import {normalizeNamedTableChecks,CHECK_NORMALIZATION_VERSION} from '../../../scripts/agent-restore-check-normalization.mjs';
export const COMMON_CHECK_COMPARISON_VERSION='common-named-check-equivalence-v1';
export const COMMON_CHECK_TABLES=Object.freeze(['multiplayer_game_modes','multiplayer_rule_submissions']);
const fail=()=>{throw Object.assign(Error('COMMON_CHECK_REFERENCE_UNBOUND'),{code:'COMMON_CHECK_REFERENCE_UNBOUND'});};
const sorted=rows=>[...rows].sort((a,b)=>canonical(a).localeCompare(canonical(b),'en'));
export function validateCommonCheckReference(reference,contract,originalSha256){
 if(reference?.schemaVersion!=='common-named-check-reference-v1'||reference.normalizationVersion!==CHECK_NORMALIZATION_VERSION||reference.originalContractSha256!==originalSha256||
  canonical(reference.tables)!==canonical(COMMON_CHECK_TABLES)||canonical(Object.keys(reference.variants??{}).sort())!==canonical(['pg16','pg17']))fail();
 for(const major of ['pg16','pg17']){
  const profiles=reference.variants[major];if(canonical(Object.keys(profiles).sort())!==canonical(['base69','legacy169','stream90']))fail();
  for(const profile of ['base69','legacy169','stream90']){
   if(canonical(Object.keys(profiles[profile]).sort())!==canonical(COMMON_CHECK_TABLES.map(t=>'constraints:'+t).sort()))fail();
   for(const table of COMMON_CHECK_TABLES){const key='constraints:'+table,group=profiles[profile][key],expected=contract.variants?.[major]?.[profile]?.records?.[key];
    if(!/^[a-f0-9]{64}$/.test(expected??'')||group?.originalSha256!==expected||!Array.isArray(group.rows)||!group.rows.length||catalogSha(sorted(group.rows))!==expected)fail();
   }
  }
 }
 return reference;
}
function normalized(table,rows){
 return sorted(rows.map(row=>{
  if(row.contype!=='c')return row;
  if(typeof row.conname!=='string'||typeof row.definition!=='string')return row;
  const identifier='"'+row.conname.replaceAll('"','""')+'"',sql='CREATE TABLE public."'+table+'" (CONSTRAINT '+identifier+' '+row.definition+');';
  const result=normalizeNamedTableChecks(sql);
  // Unsupported CHECK syntax keeps its original bytes; it does not acquire a
  // broader equivalence rule through a parse error or a missing named check.
  return result.normalizedCheckCount===1?{...row,definition:result.normalizedSQL}:row;
 }));
}
export function compareCommonConstraintGroup({reference,major,profile,key,actualRows,expectedSha256}){
 const table=typeof key==='string'&&key.startsWith('constraints:')?key.slice('constraints:'.length):null,group=reference?.variants?.['pg'+major]?.[profile]?.[key];
 if(!COMMON_CHECK_TABLES.includes(table)||!Array.isArray(actualRows)||!group||group.originalSha256!==expectedSha256||catalogSha(sorted(group.rows))!==expectedSha256)return {matches:false};
 const actualSha256=catalogSha(sorted(actualRows)),exact=actualSha256===expectedSha256;
 const matches=exact||canonical(normalized(table,actualRows))===canonical(normalized(table,group.rows));
 return {matches,normalized:matches&&!exact,comparisonVersion:COMMON_CHECK_COMPARISON_VERSION,key,originalSha256:expectedSha256,actualSha256};
}
