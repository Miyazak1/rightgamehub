import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {loadCommonEvolution,validateEvolutionIndex,applyCommonEvolution} from '../../apps/api/src/agent-common-schema-evolution.mjs';
const root=path.resolve(import.meta.dirname,'../..');
test('release chain rejects reordered, skipped, repeated and path-substituted units',async()=>{
 const raw=JSON.parse(await fs.readFile(root+'/apps/api/common-schema/evolution-index.json'));assert.equal(validateEvolutionIndex(raw).length,3);
 for(const mutate of [x=>x.releases.reverse(),x=>x.releases[1].parentReleaseSha256='0'.repeat(64),x=>x.releases[1].units[0].ordinal=93,x=>x.releases[0].units[0].path='../outside.sql',x=>x.releases[0].units[0].unitId='common-0092-false-id']){const x=structuredClone(raw);mutate(x);assert.throws(()=>validateEvolutionIndex(x),/COMMON_EVOLUTION_/);}
});
test('changed index, payload and escaping unit link cannot obtain a database connection',async()=>{
 let calls=0;const pool={connect(){calls++;throw Error('MUST_NOT_CONNECT');}};
 for(const mode of ['index','payload','symlink']){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'evolution-'));await fs.mkdir(path.join(dir,'apps/api'),{recursive:true});for(const p of ['migrations','common-schema'])await fs.cp(root+'/apps/api/'+p,dir+'/apps/api/'+p,{recursive:true});
  const unit=dir+'/apps/api/common-schema/units/common-0091-schema-transitions.sql';if(mode==='index')await fs.appendFile(dir+'/apps/api/common-schema/evolution-index.json',' ');if(mode==='payload')await fs.appendFile(unit,'-- changed\n');if(mode==='symlink'){await fs.unlink(unit);await fs.symlink(root+'/apps/api/common-schema/units/common-0091-schema-transitions.sql',unit);}
  await assert.rejects(applyCommonEvolution({pool,root:dir}),new RegExp(mode==='index'?'COMMON_EVOLUTION_INDEX_CHANGED':mode==='payload'?'COMMON_EVOLUTION_PAYLOAD_CHANGED':'COMMON_EVOLUTION_PATH_ESCAPE'));
 }
 assert.equal(calls,0);
});
test('caller proof, arbitrary SQL and unknown release names never select executable input',async()=>{
 let calls=0;const pool={connect(){calls++;throw Error('MUST_NOT_CONNECT');}};
 for(const extra of [{verified:true},{proof:{}},{sql:'SELECT 1'},{payload:'anything'},{targetRelease:'unreviewed-release'}])await assert.rejects(applyCommonEvolution({pool,root,...extra}),/COMMON_EVOLUTION_(ARGUMENTS_INVALID|TARGET_UNKNOWN)/);assert.equal(calls,0);assert.equal((await loadCommonEvolution(root)).releases.length,3);
});
