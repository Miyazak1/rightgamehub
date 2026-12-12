import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {HISTORICAL_REVISIONS_FILE,sourceLfSha256,verifyHistoricalSourceRevisions} from './agent-public-historical-source-revisions.mjs';
const root=path.resolve(import.meta.dirname,'..'),output=process.argv[2]&&path.resolve(process.argv[2]);
if(process.argv.length!==3||!output||!output.startsWith(path.join(root,'docs/releases')+path.sep)||fs.existsSync(output))throw Error('FRESH_HISTORICAL_REVIEW_OUTPUT_REQUIRED');
const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,maxBuffer:8*1024*1024}),readFile=p=>fs.readFileSync(path.join(root,p));
const manifestBytes=readFile(HISTORICAL_REVISIONS_FILE),manifest=JSON.parse(manifestBytes),indexBindings={};
const readIndex=p=>{const blob=git('rev-parse',':'+p).toString().trim(),bytes=git('cat-file','blob',blob);indexBindings[p]=blob;return{blob,bytes};};
const result=verifyHistoricalSourceRevisions({manifest,readFile,readIndex});
// Bind the manifest itself to the index as well as its public source targets.
for(const p of [HISTORICAL_REVISIONS_FILE,manifest.baselineAudit.path,...manifest.revisions.flatMap(r=>r.currentSourceBindings.map(b=>b.path))]){
 const indexed=readIndex(p);if(sourceLfSha256(indexed.bytes)!==sourceLfSha256(readFile(p)))throw Error('HISTORICAL_REVIEW_RECEIPT_INDEX_CHANGED');
}
const receipt={schemaVersion:'agent-public-historical-source-revisions-acceptance-v1',date:new Date().toISOString().slice(0,10),...result,manifest:{path:HISTORICAL_REVISIONS_FILE,lfSha256:sourceLfSha256(manifestBytes)},verificationLfSha256:Object.fromEntries(['scripts/agent-public-historical-source-revisions.mjs','scripts/verify-agent-public-historical-source-revisions-local.mjs'].map(p=>[p,sourceLfSha256(readFile(p))])),indexBindings,onlineTouched:false,modelsInvoked:false,oldTasksRetried:false};
fs.writeFileSync(output,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
