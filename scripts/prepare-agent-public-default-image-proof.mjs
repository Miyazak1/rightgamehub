// Bind ordinary Dockerfile copies and the build-stage receipt to immutable images.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
const [directory]=process.argv.slice(2).map(p=>path.resolve(p)),sha=b=>createHash('sha256').update(b).digest('hex');
if(process.argv.length!==3||!/^E:\\CodexData\\build\\Right\\/i.test(directory))throw Error('EXPLICIT_DEFAULT_BUILD_REQUIRED');
const input=path.join(directory,'images.json'),built=JSON.parse(fs.readFileSync(input));if(built.result!=='DEFAULT_PUBLIC_DOCKER_IMAGES_BUILT_PENDING_ACCEPTANCE')throw Error('COMPLETED_DEFAULT_IMAGES_REQUIRED');
const target=path.join(directory,'verification-input');if(fs.existsSync(target))throw Error('FRESH_DEFAULT_PROOF_REQUIRED');
const run=args=>{const result=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:4*1024*1024});if(result.status!==0)throw Error('DEFAULT_IMAGE_PROOF_READ_FAILED');return result.stdout;};
for(const role of ['api','qq','web'])if(run(['image','inspect',built.images[role].id,'--format','{{.Id}}']).trim()!==built.images[role].id)throw Error('DEFAULT_IMAGE_ID_CHANGED');
const indexedSourcesByRole={};
for(const role of ['api','qq']){
 const file=role==='qq'?'deploy/Dockerfile.qq-channel':'deploy/Dockerfile.api',text=fs.readFileSync(path.join(built.context,file),'utf8'),stage=text.split(/^FROM .+ AS runtime\s*$/mi)[1];if(!stage)throw Error('EXPLICIT_RUNTIME_STAGE_REQUIRED');
 const copies=stage.split(/\r?\n/).filter(line=>/^COPY (?!-)/.test(line)).flatMap(line=>line.trim().split(/\s+/).slice(1,-1));
 if(copies.some(p=>p.startsWith('/')||p.includes('*')||p.includes('..')))throw Error('EXPLICIT_LOCAL_COPY_SCOPE_REQUIRED');
 // The default context deliberately excludes environment files, including
 // tracked examples; no secret-bearing environment file enters an image.
 if(!fs.readFileSync(path.join(built.context,'.dockerignore'),'utf8').includes('**/.env.*'))throw Error('ENVIRONMENT_CONTEXT_EXCLUSION_REQUIRED');
 indexedSourcesByRole[role]=built.sourceFiles.filter(f=>!/^\.env(?:\.|$)/.test(path.posix.basename(f.path))&&copies.some(p=>f.path===p||f.path.startsWith(p+'/')));
 if(!indexedSourcesByRole[role].length)throw Error('DEFAULT_SOURCE_SCOPE_REQUIRED');
}
const compiled=JSON.parse(run(['run','--rm','--pull','never','--network','none','--read-only','--entrypoint','/bin/cat',built.images.web.id,'/usr/share/gamehub/public-build-acceptance.json']));
if(compiled.result!=='PUBLIC_WEB_FROZEN_DEPENDENCIES_AND_ASSETS_BUILT'||compiled.fontFiles?.length!==60||!compiled.webFiles?.length)throw Error('BAKED_WEB_BUILD_RECEIPT_REQUIRED');
for(const [file,hash]of Object.entries(compiled.sourceInputs)){
 if(file.includes('..')||path.isAbsolute(file))throw Error('COMPILED_PATH_OUTSIDE_SOURCE');const raw=fs.readFileSync(path.join(built.context,file));if(sha(raw)!==hash.rawSha256)throw Error('DEFAULT_COMPILED_INPUT_CHANGED:'+file);
}
if(compiled.lockLfSha256!==sha(fs.readFileSync(path.join(built.context,'pnpm-lock.yaml'),'utf8').replace(/\r\n?/g,'\n')))throw Error('COMPILED_FROZEN_LOCK_CHANGED');
const configuration=built.sourceFiles.find(f=>f.path==='deploy/Caddyfile');if(!configuration)throw Error('REVIEWED_PUBLIC_CONFIG_REQUIRED');
fs.mkdirSync(target);fs.writeFileSync(path.join(target,'web-build-acceptance.json'),JSON.stringify(compiled,null,2)+'\n');
const result={...built,result:'PUBLIC_DEFAULT_IMAGES_BUILT_PENDING_ACCEPTANCE',indexedSourcesByRole,webConfiguration:configuration,webFiles:compiled.webFiles,baseImages:{node:built.nodeBase},compiledReceiptSha256:sha(JSON.stringify(compiled)),ordinaryDockerfiles:true,sourceBusinessLayersInherited:false};
fs.writeFileSync(path.join(target,'images.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:result.result,roles:Object.keys(indexedSourcesByRole),webFiles:compiled.webFiles.length}));
