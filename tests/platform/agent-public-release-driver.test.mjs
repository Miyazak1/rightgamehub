import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {loadPublicReleaseDriver,PUBLIC_RELEASE_DRIVER_SHA256} from '../../scripts/agent-public-release-driver.mjs';
test('driver metadata and bytes must match the pinned portable build before any module executes',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'public-driver-refusal-')),manifest=path.join(directory,'driver.json'),file=path.join(directory,'pg-driver.cjs');
 try{
  fs.writeFileSync(file,"throw Error('UNPINNED_DRIVER_EXECUTED')");const good={schemaVersion:'agent-public-release-driver-v1',package:{name:'pg',version:'8.23.0'},file:'pg-driver.cjs',nodeMajor:22,sha256:PUBLIC_RELEASE_DRIVER_SHA256,bytes:fs.statSync(file).size};
  for(const changed of [{...good,sha256:'0'.repeat(64)},{...good,file:'../pg-driver.cjs'},{...good,package:{name:'pg',version:'other'}},good]){fs.writeFileSync(manifest,JSON.stringify(changed));assert.throws(()=>loadPublicReleaseDriver(manifest),/PUBLIC_RELEASE_(PINNED_DRIVER_REQUIRED|DRIVER_CHANGED)/);}
 }finally{const relative=path.relative(fs.realpathSync(os.tmpdir()),fs.realpathSync(directory));assert(relative&&!path.isAbsolute(relative)&&!relative.startsWith('..'));fs.rmSync(directory,{recursive:true,force:true});}
});
