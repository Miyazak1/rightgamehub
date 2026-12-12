// Exact pure-JS driver built from existing reviewed pg 8.23.0 dependencies.
// Compile the bytes actually hashed, avoiding a hash/require filesystem race.
import fs from 'node:fs';import path from 'node:path';import {createRequire,builtinModules} from 'node:module';import {compileFunction} from 'node:vm';
import {digest,fileReceipt} from './agent-public-release-common.mjs';
export const PUBLIC_RELEASE_DRIVER_SHA256='9e0de5ab5b7984c6ecf50034fab9ab2e76a0984dd25d3c81bc2ff2598a4b5bae';
const fail=code=>{throw Object.assign(Error(code),{code});};
function regular(file,limit){const resolved=path.resolve(file),s=fs.lstatSync(resolved);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>limit||fs.realpathSync(resolved)!==resolved)fail('PUBLIC_RELEASE_DRIVER_FILE_INVALID');return resolved;}
export function loadPublicReleaseDriver(manifestFile){
 if(Number(process.versions.node.split('.')[0])!==22)fail('PUBLIC_RELEASE_EXISTING_NODE22_REQUIRED');
 const manifestPath=regular(manifestFile,256*1024),manifest=JSON.parse(fs.readFileSync(manifestPath));
 if(manifest.schemaVersion!=='agent-public-release-driver-v1'||manifest.package?.name!=='pg'||manifest.package.version!=='8.23.0'||manifest.file!=='pg-driver.cjs'||manifest.nodeMajor!==22||manifest.sha256!==PUBLIC_RELEASE_DRIVER_SHA256)fail('PUBLIC_RELEASE_PINNED_DRIVER_REQUIRED');
 const file=regular(path.join(path.dirname(manifestPath),manifest.file),1024*1024),bytes=fs.readFileSync(file);
 if(bytes.length!==manifest.bytes||digest(bytes)!==PUBLIC_RELEASE_DRIVER_SHA256)fail('PUBLIC_RELEASE_DRIVER_CHANGED');
 const nativeRequire=createRequire(file),builtins=new Set(builtinModules.map(x=>x.replace(/^node:/,''))),requireBuiltin=name=>{if(typeof name!=='string'||!builtins.has(name.replace(/^node:/,'')))fail('PUBLIC_RELEASE_DRIVER_EXTERNAL_MODULE_REFUSED');return nativeRequire(name);},module={exports:{}};
 compileFunction(bytes.toString('utf8'),['exports','require','module','__filename','__dirname'],{filename:file})(module.exports,requireBuiltin,module,file,path.dirname(file));
 if(['Pool','Query','Client'].some(name=>typeof module.exports[name]!=='function'))fail('PUBLIC_RELEASE_DRIVER_EXPORTS_REQUIRED');
 return Object.freeze({Pool:module.exports.Pool,Query:module.exports.Query,Client:module.exports.Client,receipts:[fileReceipt(manifestPath),fileReceipt(file)],version:'8.23.0',nativeDriverAllowed:false});
}
