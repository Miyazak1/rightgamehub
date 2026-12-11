import test from 'node:test';import assert from 'node:assert/strict';import {parseHandoverFixtureFlags as parse} from './agent-public-handover-fixture-flags.mjs';
test('fresh-fixture modes select one explicit fault and an optional retained historical SQL fixture',()=>{
 assert.deepEqual(parse([]),{lostRelease:false,lostSchema:false,legacyFixture:null,unadoptedLegacy:false});assert.deepEqual(parse(['--legacy-source','E:/retained-fixture','--lost-schema-reply']),{lostRelease:false,lostSchema:true,legacyFixture:'E:/retained-fixture',unadoptedLegacy:false});assert.equal(parse(['--lost-release-reply']).lostRelease,true);
 assert.deepEqual(parse(['--unadopted-legacy-source','E:/retained-fixture','--lost-schema-reply']),{lostRelease:false,lostSchema:true,legacyFixture:'E:/retained-fixture',unadoptedLegacy:true});
});
test('duplicate, conflicting, missing, unknown and executable-looking options never reach a Docker adapter',()=>{
 for(const args of [['--lost-schema-reply','--lost-schema-reply'],['--lost-release-reply','--lost-schema-reply'],['--legacy-source'],['--legacy-source','--lost-schema-reply'],['--legacy-source','one','--legacy-source','two'],['--unadopted-legacy-source'],['--unadopted-legacy-source','one','--legacy-source','two'],['--legacy-source','one','--unadopted-legacy-source','two'],['--apply'],['--exec','rm'],['literal-extra'],[null]])assert.throws(()=>parse(args),/FLAGS_INVALID/);
});
