import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {adoptLegacyCommonSchema,loadCommonCatalogContract} from '../../apps/api/src/agent-common-schema-contract.mjs';
import {canonical,catalogSha} from '../../apps/api/src/agent-common-schema-catalog.mjs';
const root=path.resolve(import.meta.dirname,'../..');
test('caller verification switches and copied evidence are never accepted as adoption input',async()=>{
 let calls=0;const pool={connect(){calls++;throw Error('MUST_NOT_CONNECT');}};
 for(const extra of [{verified:true},{proof:{verified:true}},{execute:true},{expectedHash:'copied'}])await assert.rejects(adoptLegacyCommonSchema({pool,root,...extra}),/COMMON_EXPLICIT_POOL_AND_ROOT_ONLY/);assert.equal(calls,0);
});
test('reference catalog is source-pinned; changed JSON and escaping symlinks are refused',async()=>{
 for(const mode of ['changed','symlink']){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'common-contract-'));await fs.mkdir(path.join(dir,'apps/api/common-schema'),{recursive:true});const file=path.join(dir,'apps/api/common-schema/catalog-contract.json');
  if(mode==='changed')await fs.writeFile(file,'{}\n');else await fs.symlink(path.join(root,'apps/api/common-schema/catalog-contract.json'),file);
  await assert.rejects(loadCommonCatalogContract(dir),new RegExp(mode==='changed'?'COMMON_CONTRACT_FILE_CHANGED':'COMMON_CONTRACT_PATH_ESCAPE'));
 }
 const contract=await loadCommonCatalogContract(root);assert.equal(Object.keys(contract.variants).length,2);assert.equal(contract.commonScope.relations.length,293);
});
test('canonicalization fixes object ordering and preserves array, literal and semantic changes',()=>{
 assert.equal(canonical({z:1,a:{d:2,b:3}}),canonical({a:{b:3,d:2},z:1}));assert.notEqual(catalogSha([1,2]),catalogSha([2,1]));assert.notEqual(catalogSha({constraint:'x>1'}),catalogSha({constraint:'x>=1'}));
});
