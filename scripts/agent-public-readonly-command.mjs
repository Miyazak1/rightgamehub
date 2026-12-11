// Shared, fixed-view command loader. Importing this module performs no I/O.
// Command generation hashes the full registered source closure; execution
// verifies those bytes before importing any host diagnostic implementation.
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
const qq=Object.freeze(['agent-public-readonly-command.mjs','agent-public-compose-review-reader.mjs','agent-public-historical-readonly-window-contracts.mjs','agent-public-historical-outbox-classification.mjs','agent-public-historical-window-proof-contracts.mjs','agent-public-historical-review-safety-contracts.mjs']);
const native=Object.freeze([...qq,'agent-public-native-observation.mjs','agent-public-native-mode-reader.mjs','agent-public-compose-model-reader.mjs','agent-public-domain-review-reader.mjs','agent-public-native-gateway-contract.mjs','agent-public-release-common.mjs','agent-public-historical-compose-context-contracts.mjs','agent-production-entry-window.mjs','agent-public-historical-shared-entry-contracts.mjs','agent-public-release-review.mjs','agent-public-replacement-profile.mjs']);
export const PUBLIC_READONLY_SOURCE_FILES=Object.freeze({window:qq,outbox:qq,'native-mode':native});
const sources=JSON.stringify(PUBLIC_READONLY_SOURCE_FILES);
export const PUBLIC_READONLY_NODE=String.raw`
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {pathToFileURL} from 'node:url';import {spawnSync} from 'node:child_process';
const fail=code=>{throw Error(code);},sha=b=>createHash('sha256').update(b.toString('utf8').replace(/\r\n?/g,'\n')).digest('hex');
try {
 const root=process.env.PUBLIC_AGENT_RELEASE_ROOT,view=process.env.PUBLIC_AGENT_READONLY_VIEW,registry=`+sources+String.raw`;
 if(!root||!path.isAbsolute(root)||path.resolve(root)!==root||fs.realpathSync(root)!==root||!Object.hasOwn(registry,view))fail('EXACT_PUBLIC_RELEASE_ROOT_AND_VIEW_REQUIRED');
 for(const directory of [root,path.join(root,'scripts')]){const s=fs.lstatSync(directory);if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o022))fail('READONLY_SOURCE_DIRECTORY_UNSAFE');}
 const expected=registry[view],hashes=JSON.parse(process.env.PUBLIC_AGENT_READONLY_INPUTS??'null');
 if(!hashes||typeof hashes!=='object'||Array.isArray(hashes)||JSON.stringify(Object.keys(hashes).sort())!==JSON.stringify(expected.slice().sort()))fail('READONLY_SOURCE_BINDING_REQUIRED');
 for(const name of expected){const file=path.join(root,'scripts',name),s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||(s.mode&0o022)||fs.realpathSync(file)!==file||!/^[a-f0-9]{64}$/.test(hashes[name])||sha(fs.readFileSync(file))!==hashes[name])fail('READONLY_PUBLIC_SOURCE_CHANGED');}
 const module=name=>import(pathToFileURL(path.join(root,'scripts',name)).href);
 if(view==='native-mode'){
  const {readOnlyModeVerification}=await module('agent-public-native-observation.mjs'),result=await readOnlyModeVerification({root:process.env.PUBLIC_NATIVE_RECORD_ROOT??'/www/backup/gamehub',expectedAccount:process.env.PUBLIC_QQ_EXPECTED_ACCOUNT});
  if(result.errors.length)process.exitCode=1;else if(result.verification?.result==='READONLY_GATEWAY_MODE_HAS_BLOCKERS')process.exitCode=2;
 }else{
  const {PublicComposeReviewReader}=await module('agent-public-compose-review-reader.mjs'),{assertReadOnlyDocker}=await module('agent-public-historical-review-safety-contracts.mjs'),{collectWSWindow,OUTBOX_WINDOW_SQL,collectOutboxClassification}=await module('agent-public-historical-readonly-window-contracts.mjs');
  const run=args=>{assertReadOnlyDocker(args);const r=spawnSync('docker',args,{encoding:'utf8',timeout:45000,maxBuffer:16*1024*1024});if(r.status!==0||r.error||r.signal)fail('READONLY_DOCKER_READ_FAILED');return r.stdout.trim();},reader=new PublicComposeReviewReader(root,{run});
  const reference=(name,key,container)=>{const c=reader.inspect(name),entries=c.Config?.Env;if(!Array.isArray(entries))fail('DATABASE_REFERENCE_REQUIRED');const matches=entries.filter(v=>typeof v==='string'&&v.startsWith(key+'='));if(matches.length!==1)fail('DATABASE_REFERENCE_REQUIRED');const u=new URL(matches[0].slice(key.length+1)),user=decodeURIComponent(u.username),database=decodeURIComponent(u.pathname.slice(1));if(!['postgres:','postgresql:'].includes(u.protocol)||!u.hostname||!user||!database||![user,database].every(v=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(v)))fail('DATABASE_REFERENCE_INVALID');return{container,user,database};};
  const databases={api:reference('gamehub-production-api-1','DATABASE_URL','gamehub-production-postgres-1'),qq:reference('mooyu-qq-worker-1','QQ_DATABASE_URL','mooyu-qq-postgres-1')};
  if(view==='outbox')collectOutboxClassification(reader,databases.api,OUTBOX_WINDOW_SQL);else collectWSWindow(reader,databases);
 }
}catch(e){console.log(JSON.stringify({result:'PUBLIC_QQ_DIAGNOSTIC_READ_FAILED',code:/^[A-Z][A-Z0-9_]{0,99}$/.test(e.message??'')?e.message:'READ_FAILED',eventsModified:false,servicesRestarted:false,tasksRetried:false,configurationWritten:false,locksModified:false,qqLoginOrQrRequested:false,rawMessagesOrCredentialsPrinted:false}));process.exitCode=1;}
`;
export function publicReadonlySourceBindings(view){
 if(!Object.hasOwn(PUBLIC_READONLY_SOURCE_FILES,view))throw Error('EXACT_READONLY_VIEW_REQUIRED');
 return Object.fromEntries(PUBLIC_READONLY_SOURCE_FILES[view].map(name=>{const text=fs.readFileSync(path.join(import.meta.dirname,name),'utf8').replace(/\r\n?/g,'\n');return[name,createHash('sha256').update(text).digest('hex')];}));
}
export function publicReadonlyCommand(view){
 if(!Object.hasOwn(PUBLIC_READONLY_SOURCE_FILES,view))throw Error('EXACT_READONLY_VIEW_REQUIRED');const hashes=publicReadonlySourceBindings(view);
 const nativeHeader=view==='native-mode'?': "${PUBLIC_QQ_EXPECTED_ACCOUNT:?Set the retained dedicated account}"\nexport PUBLIC_QQ_EXPECTED_ACCOUNT\nif test -n "${PUBLIC_NATIVE_RECORD_ROOT:-}"; then export PUBLIC_NATIVE_RECORD_ROOT; fi\n':'';
 return `(
set -euo pipefail
: "\${PUBLIC_AGENT_RELEASE_ROOT:?Set the exact reviewed public release directory}"
export PUBLIC_AGENT_RELEASE_ROOT
${nativeHeader}cd "$PUBLIC_AGENT_RELEASE_ROOT"
sha256sum --check SHA256SUMS
runtime="\${PUBLIC_AGENT_NODE:-node}"
case "$("$runtime" --version)" in v22.*) ;; *) printf '%s\\n' VERIFIED_NODE22_REQUIRED; exit 2 ;; esac
PUBLIC_AGENT_READONLY_INPUTS='${JSON.stringify(hashes)}' PUBLIC_AGENT_READONLY_VIEW='${view}' "$runtime" --input-type=module <<'NODE'
${PUBLIC_READONLY_NODE}
NODE
)
`;
}
