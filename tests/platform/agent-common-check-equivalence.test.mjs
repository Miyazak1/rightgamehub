import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {catalogSha} from '../../apps/api/src/agent-common-schema-catalog.mjs';
import {validateCommonCheckReference,compareCommonConstraintGroup,COMMON_CHECK_TABLES} from '../../apps/api/src/agent-common-check-equivalence.mjs';
function fixture(definition='CHECK ((((a > 0) AND (a < 5)) AND (b > 0)))'){
 const rows=[{conname:'retained_check',contype:'c',condeferrable:false,condeferred:false,convalidated:true,connoinherit:false,definition},{conname:'retained_pkey',contype:'p',condeferrable:false,condeferred:false,convalidated:true,connoinherit:false,definition:'PRIMARY KEY (a, b)'}],hash=catalogSha(rows),group={originalSha256:hash,rows};
 const reference={schemaVersion:'common-named-check-reference-v1',originalContractSha256:'a'.repeat(64),normalizationVersion:'named-table-check-and-v1',tables:[...COMMON_CHECK_TABLES],variants:{}},contract={variants:{}};
 for(const major of ['pg16','pg17']){reference.variants[major]={};contract.variants[major]={};for(const profile of ['base69','legacy169','stream90']){reference.variants[major][profile]={};contract.variants[major][profile]={records:{}};for(const table of COMMON_CHECK_TABLES){reference.variants[major][profile]['constraints:'+table]=structuredClone(group);contract.variants[major][profile].records['constraints:'+table]=hash;}}}
 // Production arrays are sorted before signing, independent of pg_catalog order.
 for(const major of ['pg16','pg17'])for(const profile of ['base69','legacy169','stream90'])for(const table of COMMON_CHECK_TABLES){const g=reference.variants[major][profile]['constraints:'+table];g.rows.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b),'en'));}
 return {rows,reference,contract,compare:actualRows=>compareCommonConstraintGroup({reference,major:16,profile:'stream90',key:'constraints:multiplayer_game_modes',actualRows,expectedSha256:hash})};
}
test('only conjunction grouping changes in named CHECKs can match the bound original group',()=>{
 const f=fixture(),actual=structuredClone(f.rows);actual[0].definition='CHECK (((a > 0) AND (a < 5) AND (b > 0)))';
 assert.equal(f.compare(actual).matches,true);assert.equal(f.compare(actual).normalized,true);assert.equal(f.compare(f.rows).normalized,false);
 for(const transform of [r=>r[0].definition=r[0].definition.replace('> 0','>= 0'),r=>r[0].definition=r[0].definition.replace('AND','OR'),r=>r[0].convalidated=false,r=>r[0].connoinherit=true,r=>r[0].condeferrable=true,r=>r[0].conname='another_check',r=>r[1].definition='PRIMARY KEY (b, a)',r=>r.push({...r[0],conname:'extra_check'})]){const changed=structuredClone(actual);transform(changed);assert.equal(f.compare(changed).matches,false);}
 assert.equal(compareCommonConstraintGroup({reference:f.reference,major:16,profile:'stream90',key:'policies:multiplayer_game_modes',actualRows:actual,expectedSha256:catalogSha(f.rows)}).matches,false);
});
test('the actual reference remains bound to all twelve original signed groups and rejects substituted reference data',()=>{
 const reference=JSON.parse(fs.readFileSync(new URL('../../apps/api/common-schema/check-equivalence-contract.json',import.meta.url))),contract=JSON.parse(fs.readFileSync(new URL('../../apps/api/common-schema/catalog-contract.json',import.meta.url))),sha='f6f16160d63b221ee3dbdb142845f2c78568dc1b51f8dfed9f4adf93329afcc2';
 assert.equal(validateCommonCheckReference(reference,contract,sha),reference);
 for(const mutate of [r=>r.tables.push('unreviewed'),r=>r.normalizationVersion='unknown',r=>r.originalContractSha256='b'.repeat(64),r=>r.variants.pg16.stream90['constraints:multiplayer_game_modes'].rows[0].definition+=' changed',r=>delete r.variants.pg17.legacy169]){const changed=structuredClone(reference);mutate(changed);assert.throws(()=>validateCommonCheckReference(changed,contract,sha),/REFERENCE_UNBOUND/);}
});
test('unsupported CHECK forms do not receive a general SQL equivalence exemption',()=>{
 const f=fixture('CHECK ((a BETWEEN 1 AND 5) AND (b > 0))'),changed=structuredClone(f.rows);changed[0].definition='CHECK (((a BETWEEN 1 AND 5)) AND (b > 0))';assert.equal(f.compare(changed).matches,false);
});
