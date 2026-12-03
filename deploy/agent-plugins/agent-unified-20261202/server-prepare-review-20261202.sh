#!/usr/bin/env bash
# Read production; write only new private review files. No image import or service action.
set -euo pipefail
umask 077

node_hash=$(docker exec gamehub-production-api-1 node -e 'const fs=require("node:fs"),c=require("node:crypto");console.log(c.createHash("sha256").update(fs.readFileSync(process.execPath)).digest("hex"))')
[[ "$node_hash" =~ ^[a-f0-9]{64}$ ]] || { printf '%s\n' 'CURRENT_API_NODE_HASH_UNAVAILABLE'; exit 2; }
runtime=''
for candidate in /root/mooyu-qq-gateway-runtime-*/node /root/mooyu-github-search-runtime-*/node; do
  if test -f "$candidate" && test -x "$candidate" && test ! -L "$candidate" && printf '%s  %s\n' "$node_hash" "$candidate" | sha256sum --check --status -; then
    case "$("$candidate" --version)" in v22.*) runtime=$candidate; break ;; esac
  fi
done
if test -z "$runtime"; then
  for candidate in "$(command -v node || true)" /www/server/nodejs/*/bin/node; do
    if test -f "$candidate" && test -x "$candidate" && printf '%s  %s\n' "$node_hash" "$candidate" | sha256sum --check --status -; then
      case "$("$candidate" --version)" in v22.*) runtime=$candidate; break ;; esac
    fi
  done
fi
test -n "$runtime" || { printf '%s\n' 'VERIFIED_EXISTING_NODE22_NOT_FOUND noFilesWritten=true servicesRestarted=false'; exit 2; }

nice -n 10 "$runtime" --input-type=module <<'PREPARE_PRIVATE_REVIEW_NODE'
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
const base='/www/backup/gamehub',sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const roles={api:'gamehub-production-api-1',executor:'gamehub-production-agent-interactions-1',web:'gamehub-production-web-1',qq:'mooyu-qq-worker-1'};
const expectedImages={api:'sha256:d92db303963848c4be69594b1020cb53ecc8bb299fda54700bcb704180f85875',qq:'sha256:6872ac0c4673f212d478adb620bfb16b57b63410caf2e8bdbab4210ba5f7f1f0',web:'sha256:10b62bdf5c762bc1813122f68fb8eb484d70b719c260e443349ddb270107cd11'};
const fail=code=>{throw Error(code)},read=(args,optional=false)=>{const r=spawnSync('docker',args,{encoding:'utf8',timeout:30000,maxBuffer:16000000});if(r.status!==0){if(optional)return null;fail('DOCKER_READ_FAILED');}return r.stdout.trim();};
const inspect=name=>JSON.parse(read(['inspect',name]))[0],env=c=>Object.fromEntries(c.Config.Env.map(v=>{const i=v.indexOf('=');return[v.slice(0,i),v.slice(i+1)];}));
const papers=['PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED','PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED'];
const lockNames=['agent-cutover-files-20261122-r1','agent-cutover-files-post-paper-20261122-r1','agent-cutover-files-post-paper-20261123-r2'];
try{
 const candidates=fs.readdirSync(base,{withFileTypes:true}).filter(d=>d.isDirectory()&&!d.isSymbolicLink()&&/^agent-unified-20261202-r2-[A-Za-z0-9]{8}$/.test(d.name)).map(d=>path.join(base,d.name)).filter(dir=>{try{const m=JSON.parse(fs.readFileSync(path.join(dir,'release-manifest.json')));return m.sourceHead==='b4b953716b5320e66a9a789d545471d0cc6c22ea'&&Object.entries(expectedImages).every(([role,id])=>m.images?.[role]?.id===id)&&m.features?.banterDefaultEnabled===false;}catch{return false;}});
 if(candidates.length!==1)fail('UNIQUE_VERIFIED_RELEASE_DIRECTORY_REQUIRED');const releaseDirectory=candidates[0];
 const sum=spawnSync('sha256sum',['--check','--status','SHA256SUMS'],{cwd:releaseDirectory,encoding:'utf8',timeout:180000});if(sum.status!==0)fail('RELEASE_CHECKSUM_MISMATCH');
 const snapshots=Object.fromEntries(Object.entries(roles).map(([role,name])=>[role,inspect(name)]));
 if(Object.values(snapshots).some(c=>!c.State.Running))fail('RUNNING_TARGET_ROLES_REQUIRED');
 const api=env(snapshots.api),executor=env(snapshots.executor),qq=env(snapshots.qq),agentId=api.AGENT_INTERACTIONS_AGENT_USER_ID;
 if(agentId!=='c98abda1-d115-4e05-9c2e-43f68119386a'||[executor.AGENT_INTERACTIONS_AGENT_USER_ID,qq.QQ_ADMIN_AGENT_USER_ID].some(id=>id!==agentId))fail('CURRENT_AGENT_IDENTITY_REVIEW_REQUIRED');
 if([api,executor,qq].some(e=>papers.some(k=>e[k]!=null&&e[k]!=='false')))fail('PAPERS_MUST_REMAIN_CLOSED');
 const database=(role,container)=>{const e=role==='api'?api:qq,u=new URL(e[role==='api'?'DATABASE_URL':'QQ_DATABASE_URL']),db=inspect(container),networkAliases=Object.values(db.NetworkSettings.Networks??{}).flatMap(n=>n.Aliases??[]);if(!db.State.Running||!networkAliases.includes(u.hostname)||u.port&&u.port!=='5432'||!u.username||u.pathname.length<2)fail('CURRENT_DATABASE_IDENTITY_REVIEW_REQUIRED');return{container,user:decodeURIComponent(u.username),database:decodeURIComponent(u.pathname.slice(1))};};
 const databases={api:database('api','gamehub-production-postgres-1'),qq:database('qq','mooyu-qq-postgres-1')};
 const locks=lockNames.map(name=>{const file=path.join(base,name,'state.private.json'),st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>2097152)fail('OLD_LOCK_REVIEW_REQUIRED');const data=fs.readFileSync(file);if(JSON.parse(data).executionLocked!==true)fail('OLD_EXECUTION_LOCK_NOT_RETAINED');return{file,sha256:sha(data)};});
 const all=read(['ps','-a','--format','{{.Names}}']).split(/\r?\n/).filter(Boolean),protectedNames=all.filter(n=>!Object.values(roles).includes(n));
 if(!protectedNames.includes('mooyu-qq-napcat-1')||!Object.values(databases).every(d=>protectedNames.includes(d.container)))fail('PROTECTED_INVENTORY_REQUIRED');
 if(protectedNames.filter(n=>/paper/i.test(n)).some(n=>inspect(n).State.Running))fail('PAPER_CONTAINER_RUNNING');
 const images=Object.entries(expectedImages).map(([role,id])=>({role,id,present:read(['image','inspect',id,'--format','{{.Id}}'],true)===id}));
 // No credentials are copied into this spec. Existing services and configuration remain untouched.
 const spec={mode:'unified',agentId,roles,databases,protected:protectedNames.sort(),oldLockFiles:locks.map(l=>l.file)};
 const reviewDirectory=fs.mkdtempSync(path.join(base,'agent-unified-review-20261202-'));fs.chmodSync(reviewDirectory,0o700);
 const specFile=path.join(reviewDirectory,'server-spec.private.json');fs.writeFileSync(specFile,JSON.stringify(spec,null,2)+'\n',{mode:0o600,flag:'wx'});
 const nodeSha256=sha(fs.readFileSync(process.execPath)),quote=value=>"'"+value.replaceAll("'","'\\''")+"'",planFile=path.join(reviewDirectory,'plan.readonly.review.sh');
 const checks=[process.execPath,specFile].map(file=>"printf '%s  %s\\n' "+quote(file===process.execPath?nodeSha256:sha(fs.readFileSync(specFile)))+' '+quote(file)+' | sha256sum --check --status -').join('\n');
 const planInvocation=[process.execPath,path.join(releaseDirectory,'scripts/agent-shared-entry-release-plan.mjs'),'plan',releaseDirectory,specFile,path.join(reviewDirectory,'plan')].map(quote).join(' ');
 fs.writeFileSync(planFile,'#!/usr/bin/env bash\nset -euo pipefail\numask 077\n'+checks+'\ncd -- '+quote(releaseDirectory)+'\nsha256sum --check SHA256SUMS\nnice -n 10 '+planInvocation+'\n',{mode:0o600,flag:'wx'});
 const report={result:'PRIVATE_PLAN_INPUTS_PREPARED_NO_EXECUTION',releaseDirectory,reviewDirectory,specFile,planFile,nodeRuntime:process.execPath,nodeSha256,roleContainers:Object.fromEntries(Object.entries(snapshots).map(([role,c])=>[role,{name:roles[role],id:c.Id,image:c.Image,startedAt:c.State.StartedAt}])),protectedContainerCount:protectedNames.length,oldLocks:locks,images,fullPlanRun:false,planCommandGenerated:true,nextStep:images.every(i=>i.present)?'RUN_READONLY_PLAN_WITH_VERIFIED_NODE':'REVIEW_IMAGE_IMPORT_SEPARATELY',productionConfigurationChanged:false,newPrivateReviewFilesOnly:true,servicesRestarted:false,imagesImported:false,oldTasksRetried:false,papersEnabled:false};
 fs.writeFileSync(path.join(reviewDirectory,'preparation-report.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600,flag:'wx'});console.log(JSON.stringify(report,null,2));
}catch(error){console.log(JSON.stringify({result:'PRIVATE_PLAN_PREPARATION_STOPPED',code:/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:'READ_FAILED',servicesRestarted:false,imagesImported:false,oldTasksRetried:false,rawConfigurationOrCredentialsPrinted:false}));process.exitCode=1;}
PREPARE_PRIVATE_REVIEW_NODE
