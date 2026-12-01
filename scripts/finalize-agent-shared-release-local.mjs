import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import{spawnSync}from'node:child_process';
const root=path.resolve(import.meta.dirname,'..'),dir=path.resolve(process.argv[2]??''),labDir=path.resolve(process.argv[3]??''),testDir=path.resolve(process.argv[4]??''),base='E:/CodexData/build/Right/agent-server-preflight/20261201/';
const imageProof=path.resolve(process.argv[5]??path.join(testDir,'image-regression/acceptance.json'));
if(!imageProof.replaceAll('\\','/').toLowerCase().startsWith(base.toLowerCase()))throw Error('LOCAL_IMAGE_PROOF_REQUIRED');
if(![dir,labDir,testDir].every(p=>p.replaceAll('\\','/').toLowerCase().startsWith(base.toLowerCase()))||fs.existsSync(path.join(dir,'proofs')))throw Error('FRESH_LOCAL_SHARED_FINALIZATION_REQUIRED');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'')),sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const manifest=read(path.join(dir,'release-manifest.json')),packaged=read(path.join(labDir,'shared-package-acceptance.json')),qq=read(path.join(labDir,'formal-qq-acceptance.json')),migration=read(path.join(testDir,'migration-acceptance.json')),live=read(path.join(root,'docs/releases/agent-shared-live-acceptance-20261201.json')),regression=read(manifest.acceptance.regressionProofPath),quotes=read(path.join(root,'docs/releases/agent-cross-member-quotes-stability-acceptance-20261201.json')),imageRegression=read(imageProof),pure=read(path.join(testDir,'release-pure-acceptance.json'));
assert.equal(packaged.result,'SHARED_PACKAGE_IMAGE_AND_API_ACCEPTED');assert.equal(packaged.apiImage,manifest.images.api.id);assert.equal(packaged.qqImage,manifest.images.qq.id);
assert.equal(qq.result,'FORMAL_QQ_PROTOCOL_ACCEPTED');assert.equal(qq.apiImage,manifest.images.api.id);assert.equal(qq.qqImage,manifest.images.qq.id);assert.equal(qq.packagedSources,true);assert.equal(qq.audit.providerCalls,0);assert.equal(qq.originalRealQQServicesTouched,false);
assert.equal(migration.result,'PACKAGED_SHARED_MIGRATION_ACCEPTED');assert.equal(migration.apiImage,manifest.images.api.id);assert.equal(migration.atomicFailureRolledBack,true);
assert.equal(live.result,'AGENT_SHARED_CONVERSATIONS_REAL_LOCAL_ACCEPTED');assert(Object.values(live.checks.finalRealMatrix).every(Boolean));assert.equal(manifest.acceptance.sharedLive.sourceProofDigest,sha(fs.readFileSync(path.join(root,'docs/releases/agent-shared-live-acceptance-20261201.json'))));
assert.equal(quotes.result,'AGENT_CROSS_MEMBER_QUOTES_AND_STABILITY_LOCAL_ACCEPTED');assert.equal(manifest.acceptance.crossMemberQuotes.sourceProofDigest,sha(fs.readFileSync(path.join(root,'docs/releases/agent-cross-member-quotes-stability-acceptance-20261201.json'))));
assert.equal(imageRegression.result,'AGENT_SHARED_IMAGE_REGRESSION_LOCAL_ACCEPTED');assert.equal(imageRegression.nodeImage,manifest.images.api.id);assert.equal(imageRegression.businessSourcesMounted,false);assert(imageRegression.passedTests>=244);assert.equal(pure.passedTests,5);
for(const[file,expected]of Object.entries(regression.sourceSha256))assert.equal(sha(fs.readFileSync(path.join(root,file))),expected,file);
for(const file of manifest.files)assert.equal(sha(fs.readFileSync(path.join(root,file.path))),file.sha256,file.path);
const proofDir=path.join(dir,'proofs');fs.mkdirSync(proofDir);
for(const [name,source]of[
 ['local-regression.json',manifest.acceptance.regressionProofPath],
 ['packaged-image-regression.json',imageProof],
 ['cross-member-real-acceptance.json',path.join(root,'docs/releases/agent-cross-member-quotes-stability-acceptance-20261201.json')],
 ['release-pure-acceptance.json',path.join(testDir,'release-pure-acceptance.json')],
 ['real-shared-QQ-acceptance.json',path.join(root,'docs/releases/agent-shared-live-acceptance-20261201.json')],
 ['packaged-shared-api.json',path.join(labDir,'shared-package-acceptance.json')],
 ['packaged-QQ-protocol.json',path.join(labDir,'formal-qq-acceptance.json')],
 ['migration-acceptance.json',path.join(testDir,'migration-acceptance.json')],
 ['management-build-source-match.json',base+'shared-session-interactive-final-r1/build-acceptance.json'],
 ['management-interactive-receipts.json',base+'shared-session-live-ui-r1/interaction-receipts.json']
])fs.copyFileSync(source,path.join(proofDir,name));
const final={result:'AGENT_SHARED_RELEASE_LOCAL_ACCEPTED',at:new Date().toISOString(),sourceHeadAtBuild:manifest.sourceHead,worktreeToolChangesIncluded:manifest.worktreeChangesIncluded,images:manifest.images,sourceFilesVerified:packaged.sourceFilesVerified,existingWebResourcesPreserved:packaged.existingWebResourcesPreserved,coreRegressionPassed:regression.passedTests,releasePureTestsPassed:pure.passedTests,packagedImageRegressionPassed:imageRegression.passedTests,crossMemberQuotes:true,requiredSharedQuoteVersion:1,migrationDatabases:migration.databases,oldTableComparisons:migration.oldTablesVerified,atomicMigrationFailureRolledBack:true,packagedSharedApiControls:true,packagedQQMessages:qq.newMessages,packagedQQDuplicateNoSecondReply:qq.duplicateNoSecondReply,packagedQQReconnect:qq.socketReconnect,realQQEvidenceReused:true,realProviderCallsThisPackagingPhase:0,fullProductionBrowserRetested:false,serverInventoryVerified:false,onlineUpdated:false,oldTasksRetried:false,paperEnabled:false,updateScope:manifest.updateScope,protectedScope:manifest.protectedScope};
fs.writeFileSync(path.join(proofDir,'delivery-acceptance.json'),JSON.stringify(final,null,2)+'\n');
fs.copyFileSync(path.join(root,'docs/xiaomoyu-shared-release-r2-20261201.zh-CN.md'),path.join(dir,'README.zh-CN.md'));
fs.copyFileSync(path.join(root,'deploy/agent-plugins/server-agent-shared-baseline-readonly-r2-20261201.txt'),path.join(dir,'server-baseline-readonly.sh'));
fs.writeFileSync(path.join(dir,'server-spec.example.json'),JSON.stringify({agentId:'REPLACE_WITH_VERIFIED_AGENT_UUID',mode:'unified',roles:{api:'gamehub-production-api-1',executor:'gamehub-production-agent-interactions-1',web:'gamehub-production-web-1',qq:'mooyu-qq-worker-1'},protected:['REPLACE_WITH_ALL_PROTECTED_CONTAINER_NAMES'],databases:{api:{container:'REPLACE_API_DATABASE_CONTAINER',user:'REPLACE_USER',database:'REPLACE_DATABASE'},qq:{container:'REPLACE_QQ_DATABASE_CONTAINER',user:'REPLACE_USER',database:'REPLACE_DATABASE'}},oldLockFiles:['REPLACE_WITH_ALL_RETAINED_OLD_LOCK_ABSOLUTE_PATHS']},null,2)+'\n');
const files=[...fs.readFileSync(path.join(dir,'SHA256SUMS'),'utf8').trim().split('\n').map(l=>l.slice(66)),...fs.readdirSync(proofDir).map(f=>'proofs/'+f),'README.zh-CN.md','server-spec.example.json','server-baseline-readonly.sh'];
assert.equal(new Set(files).size,files.length);assert(files.every(f=>!/(^|\/)(private|gateway-data)\/|\.private\./.test(f)));
const sums=[];for(const file of files){const h=crypto.createHash('sha256');for await(const b of fs.createReadStream(path.join(dir,file)))h.update(b);sums.push(h.digest('hex')+'  '+file);}fs.writeFileSync(path.join(dir,'SHA256SUMS'),sums.join('\n')+'\n');
const revision=manifest.images.api.tag.split('-').at(-1),name='agent-shared-entry-20261201-'+revision+'.tar.gz',archive=path.join(path.dirname(dir),name);assert(!fs.existsSync(archive));
const packed=spawnSync('tar',['-czf',archive,'-C',dir,'SHA256SUMS',...files],{encoding:'utf8',windowsHide:true,timeout:600000});if(packed.status!==0)throw Error('SHARED_ARCHIVE_FAILED');
const h=crypto.createHash('sha256');for await(const b of fs.createReadStream(archive))h.update(b);const archiveDigest=h.digest('hex');fs.writeFileSync(archive+'.sha256',archiveDigest+'  '+name+'\n');
console.log(JSON.stringify({...final,archive,archiveSha256:archiveDigest,archiveBytes:fs.statSync(archive).size}));
