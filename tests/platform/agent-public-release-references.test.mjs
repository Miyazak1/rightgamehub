import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {publicReleaseQQConfigReference} from '../../scripts/agent-public-release-references.mjs';
import {fileReceipt} from '../../scripts/agent-public-release-common.mjs';
function fixture(action){const root=fs.mkdtempSync(path.join(os.tmpdir(),'public-release-references-')),config=path.join(root,'config');fs.mkdirSync(config);const file=path.join(config,'qq.json');fs.writeFileSync(file,JSON.stringify({botId:'100000001',groupId:'100000002',allowedUsers:['100000003']}));try{return action({root,config,file,container:{Config:{Cmd:['node','apps/qq-channel/src/cli.mjs','/config/qq.json','--run']},Mounts:[{Type:'bind',Source:config,Destination:'/config',RW:false}]}});}finally{const resolved=fs.realpathSync(root),base=fs.realpathSync(os.tmpdir());if(path.dirname(resolved)!==base||!path.basename(resolved).startsWith('public-release-references-'))throw Error('OWNED_TEMP_REQUIRED');fs.rmSync(resolved,{recursive:true});}}
test('original bind and volume references pin exact file bytes without returning policy or copying another configuration',()=>fixture(f=>{
 for(const Type of ['bind','volume']){f.container.Mounts[0].Type=Type;const r=publicReleaseQQConfigReference(f.container);assert.equal(r.channelId,'100000001:100000002');assert.deepEqual(r.file,fileReceipt(f.file));assert(!JSON.stringify(r).includes('allowedUsers'));}
 f.container.Mounts=[{Type:'bind',Source:f.file,Destination:'/config/qq.json',RW:false}];assert.deepEqual(publicReleaseQQConfigReference(f.container).file,fileReceipt(f.file));
}));
test('unmounted paths, duplicate deepest mappings and noncanonical paths are refused',()=>fixture(f=>{
 for(const mutate of [c=>c.Mounts=[],c=>c.Mounts.push({...c.Mounts[0]}),c=>c.Config.Cmd[2]='/config/../qq.json',c=>c.Config.Cmd[2]='relative/qq.json',c=>c.Config.Cmd=['sh','-c','node worker']]){const c=structuredClone(f.container);mutate(c);assert.throws(()=>publicReleaseQQConfigReference(c),/PUBLIC_RELEASE_QQ_CONFIG_/);}
}));
test('a directory junction escaping the observed mount is refused without reading or changing its configuration',()=>fixture(f=>{
 const external=path.join(f.root,'external');fs.mkdirSync(external);fs.copyFileSync(f.file,path.join(external,'qq.json'));fs.symlinkSync(external,path.join(f.config,'escape'),process.platform==='win32'?'junction':'dir');f.container.Config.Cmd[2]='/config/escape/qq.json';assert.throws(()=>publicReleaseQQConfigReference(f.container),/PATH_ESCAPE/);assert.equal(fs.readFileSync(path.join(external,'qq.json'),'utf8'),fs.readFileSync(f.file,'utf8'));
}));
