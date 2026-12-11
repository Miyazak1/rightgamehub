// Validate an exact disposable manifest graph; never install project dependencies.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..'),[out,pnpm]=process.argv.slice(2);
if(process.argv.length!==4||!/^E:\\CodexData\\build\\Right\\/i.test(path.resolve(out))||fs.existsSync(out)||!path.isAbsolute(pnpm)||!pnpm.endsWith('.mjs'))throw Error('EXPLICIT_PNPM_AND_FRESH_GRAPH_REQUIRED');
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex'),lock=fs.readFileSync(path.join(root,'pnpm-lock.yaml'),'utf8'),section=lock.slice(lock.indexOf('importers:\n')+11,lock.indexOf('\npackages:\n')),importers=[...section.matchAll(/^  ([^ ].*?):(?: \{\})?\s*$/gm)].map(x=>x[1].replace(/^['"]|['"]$/g,''));
const files=['package.json','pnpm-lock.yaml','pnpm-workspace.yaml',...importers.filter(p=>p!=='.').map(p=>p+'/package.json')];
if(!importers.includes('.')||importers.length<20||files.some(p=>path.isAbsolute(p)||p.split('/').includes('..')))throw Error('COMPLETE_MANIFEST_GRAPH_REQUIRED');
fs.mkdirSync(out,{recursive:true});const graph=path.join(out,'graph');fs.mkdirSync(graph);const sources={};
for(const p of files){const from=path.join(root,p),to=path.join(graph,p);if(!fs.statSync(from).isFile())throw Error('WORKSPACE_MANIFEST_MISSING:'+p);sources[p]=sha(from);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);}
const args=['install','--lockfile-only','--offline','--frozen-lockfile','--ignore-scripts','--config.manage-package-manager-versions=false','--config.package-manager-strict-version=false'];
const run=spawnSync(process.execPath,[pnpm,...args],{cwd:graph,encoding:'utf8',windowsHide:true,timeout:120000,env:{...process.env,npm_config_manage_package_manager_versions:'false',COREPACK_ENABLE_PROJECT_SPEC:'0',pnpm_config_pm_on_fail:'ignore'},maxBuffer:2*1024*1024});
fs.writeFileSync(path.join(out,'stdout.txt'),run.stdout??'');fs.writeFileSync(path.join(out,'stderr.txt'),run.stderr??'');if(run.status!==0)throw Error('PUBLIC_FROZEN_LOCK_CHECK_FAILED');
for(const p of files)if(sha(path.join(graph,p))!==sources[p]||sha(path.join(root,p))!==sources[p])throw Error('FROZEN_MANIFEST_CHANGED:'+p);
const unexpected=fs.readdirSync(graph).filter(p=>p==='node_modules');if(unexpected.length&&fs.readdirSync(path.join(graph,'node_modules')).some(p=>p!=='.pnpm-workspace-state-v1.json'))throw Error('DEPENDENCY_INSTALL_FORBIDDEN');
const result={result:'PUBLIC_WORKSPACE_FROZEN_LOCK_ACCEPTED',workspaceImporters:importers.length,manifestRawSha256:sources,pnpmExecutableSha256:sha(pnpm),command:args,offline:true,lockfileOnly:true,scriptsExecuted:false,existingDependenciesChanged:false,existingServicesChanged:false,onlineTouched:false};
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:result.result,workspaceImporters:importers.length}));
