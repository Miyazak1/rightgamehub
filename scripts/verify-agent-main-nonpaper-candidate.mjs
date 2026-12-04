import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {pathToFileURL} from 'node:url';

const implementation=/\.(?:mjs|cjs|js|jsx|ts|tsx|css|sql|json|yml|yaml|py|in)$/;
export function paperBoundary(file,text=''){
 if(/paper/i.test(file)&&!/(?:non-paper|no-paper|paperless)/i.test(file))return'paper-specific-path';
 if(implementation.test(file)&&!file.startsWith('docs/')&&/agent-paper|agent-arxiv-paper|paper-study|agent_(?:blog_)?paper_|paper_study_|(?:paper|Paper)(?:Study|Research|FollowUp|Intake|Discovery|Semantic|Parse|Quality|Workspace|Source)|AgentPaper|research\.paper\./.test(text))return'shared-paper-wiring';
 return null;
}

// Review validation is not application acceptance. A blocked candidate exits 2.
export async function verifyCandidate(root,planFile,out){
 if(fs.existsSync(out))throw Error('FRESH_REVIEW_OUTPUT_REQUIRED');
 const plan=JSON.parse(fs.readFileSync(planFile)),git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',maxBuffer:32*1024*1024,windowsHide:true});
 const index=new Map(git('ls-files','--stage','-z').split('\0').filter(Boolean).map(x=>{const m=x.match(/^(\d+) ([a-f0-9]+) 0\t([\s\S]+)$/);assert(m);return[m[3],m[2]];}));
 const base=new Map(git('ls-tree','-r','-z',plan.main).split('\0').filter(Boolean).map(x=>{const m=x.match(/^\d+ \w+ ([a-f0-9]+)\t([\s\S]+)$/);assert(m);return[m[2],m[1]];}));
 // Explicit planning/test artifacts only; no migration or application source
 // is exempted by adding the independent-lineage design to this candidate.
 const chosen=new Set(plan.selected.map(x=>x.path)),reviewFiles=new Set(['scripts/verify-agent-main-nonpaper-candidate.mjs','tests/platform/agent-main-nonpaper-boundary.test.mjs','docs/agent-main-nonpaper-split-20261203.zh-CN.md','docs/releases/agent-main-nonpaper-split-20261203.json','scripts/agent-common-lineage-plan.mjs','tests/platform/agent-common-lineage-plan.test.mjs','docs/agent-common-lineage-design-20261204.zh-CN.md','docs/releases/agent-common-lineage-design-20261204.json','docs/releases/agent-common-lineage-design-acceptance-20261204.json']);
 const delta=git('diff','--cached','--name-only','-z',plan.main).split('\0').filter(Boolean);
 for(const p of delta)assert(chosen.has(p)||reviewFiles.has(p),'UNREVIEWED_CANDIDATE_FILE:'+p);
 assert(plan.selected.every(x=>!/[\r\n]/.test(x.path)),'UNSUPPORTED_REVIEW_PATH');
 const worktreeHashes=execFileSync('git',['hash-object','--stdin-paths'],{cwd:root,input:plan.selected.map(x=>x.path).join('\n')+'\n',encoding:'utf8',maxBuffer:32*1024*1024,windowsHide:true}).trim().split(/\r?\n/);
 assert.equal(worktreeHashes.length,plan.selected.length);
 for(const [i,item]of plan.selected.entries()){
  assert.equal(index.get(item.path),item.sourceBlob,'SOURCE_BLOB_CHANGED:'+item.path);
  assert.equal(worktreeHashes[i],item.sourceBlob,'WORKTREE_CONTENT_CHANGED:'+item.path);
  const content=implementation.test(item.path)?fs.readFileSync(path.join(root,item.path),'utf8'):'';
  assert.equal(paperBoundary(item.path,content),null,'PAPER_BOUNDARY_VIOLATION:'+item.path);
 }
 for(const h of plan.held)assert.equal(index.get(h.path),base.get(h.path),'HELD_MAIN_FILE_CHANGED:'+h.path);
 const originalMigrations=[...base.keys()].filter(p=>/^apps\/api\/migrations\/\d{4}_.*\.sql$/.test(p));
 for(const p of originalMigrations)assert.equal(index.get(p),base.get(p),'ORIGINAL_MIGRATION_CHANGED:'+p);
 for(const m of plan.excludedMigrations)assert.equal(index.get(m),base.get(m),'EXCLUDED_SCHEMA_PRESENT:'+m);
 const migrations=await import(pathToFileURL(path.join(root,'apps/api/src/migrations.mjs')).href);let migrationFailure;
 try{await migrations.loadMigrations(path.join(root,'apps/api/migrations'));}catch(e){migrationFailure=e.message;}
 assert.match(migrationFailure??'',/migration sequence gap/,'MIGRATION_GUARD_WAS_BYPASSED');
 const result={result:'STRICT_NONPAPER_BOUNDARY_VERIFIED_INTEGRATION_BLOCKED',readyToMerge:false,readyToDeploy:false,main:plan.main,source:plan.source,candidateHead:git('rev-parse','HEAD').trim(),sourceFilesVerified:plan.selected.length,heldFilesUnchanged:plan.held.length,originalMigrationFilesUnchanged:originalMigrations.length,excludedMigrationFiles:plan.excludedMigrations.length,unexpectedChangedFiles:0,migrationGuardRetained:true,migrationFailure,conservativeStaticImportLeads:plan.blockedEdges.length,existingSourceAcceptancesAreNotCandidateIntegrationAcceptances:true,onlineTouched:false,servicesRestarted:false,modelsInvoked:false,oldTasksRetried:false};
 fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(result,null,2)+'\n');return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2),root=path.resolve(import.meta.dirname,'..');
 try{if(args.length!==4||args[0]!=='--plan'||args[2]!=='--out-dir')throw Error('EXPLICIT_PLAN_AND_FRESH_OUTPUT_REQUIRED');const result=await verifyCandidate(root,path.resolve(args[1]),path.resolve(args[3]));console.log(JSON.stringify(result));process.exitCode=2;}catch(e){console.error(e);process.exitCode=1;}
}
