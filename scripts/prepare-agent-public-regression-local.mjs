// Test-only image: exact accepted API/QQ payloads plus indexed QA resources.
import fs from 'node:fs';import path from 'node:path';import {spawnSync,execFileSync} from 'node:child_process';import {createHash,randomBytes} from 'node:crypto';
import {verifiedQaResource,preservedAcceptedScript} from './agent-public-regression-resources.mjs';
const root=path.resolve(import.meta.dirname,'..'),supplied=process.argv.slice(2),sha=b=>createHash('sha256').update(b).digest('hex');
if(supplied.length!==2)throw Error('FRESH_ISOLATED_REGRESSION_BUILD_REQUIRED');
const [proofDirectory,out]=supplied.map(p=>path.resolve(p));
if(!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out)||fs.statfsSync('E:/').bavail*fs.statfsSync('E:/').bsize<5*1024**3)throw Error('FRESH_ISOLATED_REGRESSION_BUILD_REQUIRED');
const built=JSON.parse(fs.readFileSync(path.join(proofDirectory,'images.json'))),roleRebuild=built.result==='PUBLIC_DEFAULT_IMAGES_BUILT_PENDING_ACCEPTANCE'&&built.roleRebuilt==='qq'&&JSON.stringify(built.reusedAcceptedRoles)===JSON.stringify(['api','web']);if(built.result!=='DEFAULT_PUBLIC_DOCKER_IMAGES_BUILT_PENDING_ACCEPTANCE'&&!roleRebuild)throw Error('DECLARED_DEFAULT_IMAGES_REQUIRED');
const run=(cmd,args,options={})=>{const r=spawnSync(cmd,args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024**2,...options});if(r.status!==0)throw Error('REGRESSION_BUILD_COMMAND_FAILED:'+String(r.stderr).slice(-800));return r.stdout.trim();};
// These are existing, tracked historical read-only/export fixtures consumed as
// test data, never a restored production updater or a complete release folder.
const deployFixtures=['deploy/agent-plugins/export-original-scheduler-image.sh','deploy/agent-plugins/agent-unified-20261202/server-qr-live-observe-20261203.sh','deploy/agent-plugins/agent-unified-20261202/server-prepare-review-20261202.sh'];
const qaDocuments=['docs/releases/agent-public*.json','docs/releases/agent-common*.json','docs/releases/agent-main-nonpaper-split-20261203.json'];
const paths=run('git',['ls-files','--stage','-z','--','scripts','tests',...qaDocuments,'package.json',...deployFixtures]).split('\0').filter(Boolean).map(line=>{const m=line.match(/^100(?:644|755) ([a-f0-9]{40}) 0\t(.+)$/);if(!m)throw Error('REGULAR_QA_RESOURCES_REQUIRED');return{path:m[2],blob:m[1]};}),context=path.join(out,'context');fs.mkdirSync(context,{recursive:true});
if(deployFixtures.some(p=>!paths.some(f=>f.path===p)))throw Error('INDEXED_HISTORICAL_QA_FIXTURE_REQUIRED');
const draftPath=path.join(root,'docs/releases/agent-public-regression-revisions-20261204.json');
const fencePath=path.join(root,'docs/releases/agent-public-publication-fence-revisions-20261204.json'),fence=fs.existsSync(fencePath)?JSON.parse(fs.readFileSync(fencePath)):null;
if(fs.existsSync(draftPath)){const draft=JSON.parse(fs.readFileSync(draftPath));for(const f of draft.files??[]){const raw=fs.readFileSync(path.join(root,f.path)),next=fence?.revisions.find(r=>r.path===f.path);if(next&&next.previousLfSha256!==f.lfSha256)throw Error('QA_REVISION_CHAIN_CHANGED');if(sha(raw.toString().replace(/\r\n?/g,'\n'))!==(next?.lfSha256??f.lfSha256))throw Error('DECLARED_QA_FIXTURE_CHANGED');if(!paths.some(p=>p.path===f.path))paths.push({path:f.path,blob:run('git',['rev-parse',':'+f.path])});}for(const p of [...draft.newVerificationFiles??[],...fence?.newVerificationFiles??[]])if(!paths.some(f=>f.path===p))paths.push({path:p,blob:run('git',['rev-parse',':'+p])});}
const packed=execFileSync('git',['cat-file','--batch'],{cwd:root,input:paths.map(f=>f.blob+'\n').join(''),windowsHide:true,maxBuffer:64*1024**2});let offset=0;const evidence=[];
for(const file of paths){
 const end=packed.indexOf(10,offset),m=packed.subarray(offset,end).toString().match(/^([a-f0-9]+) blob (\d+)$/);if(!m||m[1]!==file.blob)throw Error('INDEXED_QA_RESOURCE_REQUIRED');const n=Number(m[2]),indexBytes=packed.subarray(end+1,end+1+n);offset=end+n+2;
 const local=path.join(root,file.path),present=fs.existsSync(local);if(present){const s=fs.lstatSync(local);if(!s.isFile()||s.isSymbolicLink())throw Error('REGULAR_QA_WORKTREE_FILE_REQUIRED');}
 const resource=verifiedQaResource({path:file.path,indexBlob:file.blob,indexBytes,worktreeBytes:present?fs.readFileSync(local):null}),target=path.join(context,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,resource.bytes);evidence.push(resource.receipt);
}
const id=randomBytes(8).toString('hex'),api='codex-regression-api:'+id,qq='codex-regression-qq:'+id;for(const [role,tag]of [['api',api],['qq',qq]]){const expected=built.images[role].id;if(run('docker',['image','inspect',expected,'--format','{{.Id}}'])!==expected)throw Error('ACCEPTED_IMAGE_CHANGED');run('docker',['tag',expected,tag]);}
// Keep these exact existing scripts in the accepted image. Indexed context
// bytes may differ only by text line endings, but may never overwrite them.
const preservedScripts=[];
for(const name of ['scripts/agent-restore-check-normalization.mjs','scripts/link-public-workspaces.mjs']){const baked=run('docker',['run','--rm','--pull','never','--network','none','--read-only','--entrypoint','node',built.images.api.id,'-e',"process.stdout.write(require('fs').readFileSync('/app/"+name+"').toString('base64'))"]),record=preservedAcceptedScript({path:name,acceptedBytes:Buffer.from(baked,'base64'),indexBytes:fs.readFileSync(path.join(context,name))});preservedScripts.push(record);Object.assign(evidence.find(r=>r.path===name),record);}
fs.writeFileSync(path.join(context,'.dockerignore'),preservedScripts.map(r=>r.path).join('\n')+'\n');
const dockerfile=`FROM ${qq} AS qq\nFROM ${api}\nUSER root\nCOPY --from=qq /app/apps/qq-channel /app/apps/qq-channel\nCOPY --from=qq /app/node_modules/.pnpm/ws@8.22.0 /app/node_modules/.pnpm/ws@8.22.0\nCOPY tests /app/tests\nCOPY scripts /app/scripts\nCOPY docs /app/docs\nCOPY deploy /app/deploy\nCOPY package.json /app/package.json\nUSER node\n`;
fs.writeFileSync(path.join(context,'Dockerfile'),dockerfile);const tag='codex-agent-public-regression:20261204-'+id,r=spawnSync('docker',['build','--pull=false','-t',tag,context],{encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:8*1024**2});fs.writeFileSync(path.join(out,'build.stdout.txt'),r.stdout??'');fs.writeFileSync(path.join(out,'build.stderr.txt'),r.stderr??'');if(r.status!==0)throw Error('ISOLATED_REGRESSION_IMAGE_BUILD_FAILED');
for(const retained of preservedScripts){
 const bytes=Buffer.from(run('docker',['run','--rm','--pull','never','--network','none','--read-only','--entrypoint','node',tag,'-e',"process.stdout.write(require('fs').readFileSync('/app/"+retained.path+"').toString('base64'))"]),'base64');
 if(sha(bytes)!==retained.rawSha256)throw Error('ACCEPTED_IMAGE_SCRIPT_CHANGED_BY_QA_BUILD');
}
const result={result:'PUBLIC_QA_IMAGE_BUILT_PENDING_REGRESSION',image:run('docker',['image','inspect',tag,'--format','{{.Id}}']),acceptedImages:built.images,qaResourceFiles:evidence,preservedAcceptedScripts:preservedScripts,acceptedApiSourceOverridden:false,acceptedQQSourceOverridden:false,onlineTouched:false,modelsInvoked:false};fs.writeFileSync(path.join(out,'image.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:result.result,image:result.image,qaFiles:evidence.length}));
