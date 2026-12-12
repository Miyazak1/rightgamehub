// A tiny new Git fixture, not a checkout/copy of the application repository.
// Proves that new indexed files absent from the original split still block.
import fs from 'node:fs';import path from 'node:path';import {execFileSync,spawnSync} from 'node:child_process';
import {fileReceipt} from './agent-public-release-common.mjs';
const [parserInput,outInput]=process.argv.slice(2),root=path.resolve(import.meta.dirname,'..'),parser=path.resolve(parserInput??'.'),out=path.resolve(outInput??'.');
if(process.argv.length!==4||!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('FRESH_OPERATIONAL_SCOPE_FIXTURE_REQUIRED');
const pkg=JSON.parse(fs.readFileSync(path.join(parser,'package.json')));if(pkg.name!=='@babel/parser'||pkg.version!=='7.29.9')throw Error('PINNED_PARSER_REQUIRED');
fs.mkdirSync(out,{mode:0o700});for(const dir of ['scripts','tests/platform','docs/releases'])fs.mkdirSync(path.join(out,dir),{recursive:true});
const script='scripts/audit-agent-public-operational-dependencies-local.mjs',sourceHash=fileReceipt(path.join(root,script)).sha256;fs.copyFileSync(path.join(root,script),path.join(out,script));
const empty=path.join(out,'gitconfig.private');fs.writeFileSync(empty,'',{mode:0o600});const env={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:empty},git=(...args)=>execFileSync('git',args,{cwd:out,env,encoding:'utf8',windowsHide:true});
git('-c','init.defaultBranch=fixture','init','--quiet');
const marker=path.join(out,'must-not-execute.private'),newScript='scripts/public-new.mjs',newTest='tests/platform/public-new.test.mjs',fixtureHelper='scripts/missing-public-helper.mjs';
fs.writeFileSync(path.join(out,newScript),"import fs from 'node:fs';fs.writeFileSync("+JSON.stringify(marker)+",'unexpected');await import('./missing-public-helper.mjs');\n");
fs.writeFileSync(path.join(out,newTest),"import '../../scripts/missing-public-helper.mjs';throw Error('AUDIT_MUST_NOT_EXECUTE_TESTS');\n");
// A machine-local, unindexed helper must not silently satisfy a delivery edge.
// This output belongs to the fresh fixture, not the application checkout.
fs.writeFileSync(path.join(out,fixtureHelper),"throw Error('UNINDEXED_HELPER_MUST_NOT_EXECUTE');\n");
fs.writeFileSync(path.join(out,'docs/releases/agent-main-nonpaper-split-20261203.json'),JSON.stringify({selected:[],inventory:[],held:[]}));
git('-c','core.autocrlf=false','add','--',newScript,newTest,'docs/releases/agent-main-nonpaper-split-20261203.json');
const report=path.join(out,'docs/releases/audit.json'),result=spawnSync(process.execPath,[path.join(out,script),parser,report],{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024**2});
fs.writeFileSync(path.join(out,'stdout.txt'),result.stdout??'',{mode:0o600});fs.writeFileSync(path.join(out,'stderr.private.txt'),result.stderr??'',{mode:0o600});
const audit=result.status===0?JSON.parse(fs.readFileSync(report)):null,accepted=audit?.schemaVersion==='agent-public-operational-dependency-audit-v3'&&audit.blockingScope==='all-indexed-script-and-test-sources-plus-original-selection'&&audit.originalSelectedCount===0&&audit.indexedSourceScopeCount===2&&audit.parseFailures.length===0&&audit.blockedRoots.join(',')==='scripts/missing-public-helper.mjs'&&audit.blockedEdges.length===2&&audit.affectedTests.length===1&&audit.affectedTests[0].test===newTest&&!fs.existsSync(marker)&&sourceHash===fileReceipt(path.join(root,script)).sha256;
const proof={result:accepted?'PUBLIC_OPERATIONAL_NEW_SOURCE_SCOPE_LOCAL_ACCEPTED':'PUBLIC_OPERATIONAL_NEW_SOURCE_SCOPE_REVIEW_REQUIRED',auditTool:{path:script,sha256:sourceHash},verifierSha256:fileReceipt(import.meta.filename).sha256,originalSelectedCount:0,newIndexedSources:2,missingHelperReported:audit?.blockedRoots.includes('scripts/missing-public-helper.mjs')??false,unindexedHelperStillBlocked:audit?.blockedEdges.length===2&&audit.blockedEdges.every(e=>e.reason==='unindexed-current-candidate'),historicalOrFixtureCodeExecuted:fs.existsSync(marker),actualAuditReport:fs.existsSync(report)?fileReceipt(report):null,sourceRepositoryOrSelectionChanged:false,onlineTouched:false,readyToMerge:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify({result:proof.result}));if(!accepted)process.exitCode=1;
