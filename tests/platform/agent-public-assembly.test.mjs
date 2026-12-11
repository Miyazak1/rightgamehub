import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {createPublicAgentComposition} from '../../apps/api/src/agent-public-composition.mjs';
import {officialToolCapabilities} from '../../packages/agent-capabilities/src/public-index.mjs';
import {PostgresAgentResearchEvidenceRepository} from '../../apps/api/src/agent-research-evidence-repository.mjs';
import {createPublicAgentManagement} from '../../apps/api/src/agent-public-management.mjs';
import {registerPublicAgentAccountRoutes} from '../../apps/api/src/agent-public-account-routes.mjs';
const root=path.resolve(import.meta.dirname,'../..');
test('public account routes match reviewed source inventory without the excluded domain',async()=>{
 const manifest=JSON.parse(await fs.readFile(root+'/docs/releases/agent-public-management-dependencies-20261204.json'));
 const revisions=JSON.parse(await fs.readFile(root+'/docs/releases/agent-public-lifecycle-revisions-20261204.json'));const reviewed=new Map(revisions.revisions.map(r=>[r.path,r]));
 for(const entry of manifest.files){const text=(await fs.readFile(root+'/'+entry.path,'utf8')).replace(/\r\n?/g,'\n');const revision=reviewed.get(entry.path);if(revision)assert.equal(revision.previousLfSha256,entry.lfSha256);assert.equal(createHash('sha256').update(text).digest('hex'),revision?.lfSha256??entry.lfSha256);assert(!/agent-paper|paper-study|agent_paper_|paper_study_|research\.paper\./.test(text),entry.path);}
 const actual=[],app=Object.fromEntries(['get','post','put','delete'].map(method=>[method,(route)=>actual.push({method:method.toUpperCase(),path:route})]));registerPublicAgentAccountRoutes(app,{runtimeRead:{},publicationCutover:{},publicOperations:{}});assert.deepEqual(actual,manifest.retainedAccountRoutes);assert.equal(actual.length,24);assert(!actual.some(r=>/paper/.test(r.path)));
});
test('management construction and close cannot query or start automation',async()=>{
 let queries=0;const pool={query(){queries++;throw Error('NO_CONSTRUCTION_QUERY');},connect(){queries++;throw Error('NO_CONSTRUCTION_CONNECT');}},avatarService={authorize(){},upload(){},reset(){}};
 assert.throws(()=>createPublicAgentManagement({pool,composition:{service:{}},vault:{},writer:{},avatarService:{}}),/AGENT_PUBLIC_MANAGEMENT_INPUT_REQUIRED/);
 const management=createPublicAgentManagement({pool,composition:{service:{}},vault:{},writer:{},avatarService});await Promise.all([management.close(),management.close()]);assert.throws(()=>management.registerRoutes({},{}),/AGENT_PUBLIC_MANAGEMENT_CLOSED/);assert.equal(queries,0);
});
test('public source dependencies match reviewed hashes and expose only retained domains',async()=>{
 const revisions=JSON.parse(await fs.readFile(root+'/docs/releases/agent-public-lifecycle-revisions-20261204.json'));const reviewed=new Map(revisions.revisions.map(r=>[r.path,r]));
 const manifest=JSON.parse(await fs.readFile(root+'/docs/releases/agent-public-assembly-dependencies-20261204.json'));for(const entry of manifest.files){const text=(await fs.readFile(root+'/'+entry.path,'utf8')).replace(/\r\n?/g,'\n');assert.equal(createHash('sha256').update(text).digest('hex'),entry.lfSha256);assert(!/agent-paper|paper-study|agent_paper_|paper_study_|research\.paper\./.test(text),entry.path);}
 assert.deepEqual(officialToolCapabilities.map(x=>x.toolId),['knowledge-map','pdf-reader','change-radar','privacy-redactor','document-compare','spreadsheet-audit']);assert.deepEqual(Object.getOwnPropertyNames(PostgresAgentResearchEvidenceRepository.prototype),['constructor','archiveSourceArtifact','archiveGitHubRepositoryArtifact']);
});
test('API and worker construction cannot query, grant, invoke providers or end a shared pool',async()=>{
 let queries=0,ends=0;const pool={query(){queries++;throw Error('CONSTRUCTION_MUST_NOT_QUERY');},connect(){queries++;throw Error('CONSTRUCTION_MUST_NOT_CONNECT');},end(){ends++;}};const id=randomUUID(),env={AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:id,AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_SECRET_ENCRYPTION_KEY:randomBytes(32).toString('hex'),AGENT_BLOG_PUBLIC_RUNTIME_ENABLED:'true',AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID:id};
 const core=createPublicAgentComposition({pool,env,root,practiceService:{insights(){throw Error('NOT_CALLED');}}});const worker=core.createWorker();assert.deepEqual(worker.status(),{started:false,closed:false});assert.throws(()=>worker.wait(),/AGENT_PUBLIC_WORKER_STATE_INVALID/);const first=worker.close();assert.strictEqual(worker.close(),first);const closing=core.close();assert.strictEqual(core.close(),closing);await Promise.all([first,closing]);assert.equal(worker.status().closed,true);assert.throws(()=>core.createWorker(),/AGENT_PUBLIC_COMPOSITION_CLOSED/);assert.equal(queries,0);assert.equal(ends,0);
});
test('concurrent starts and restart of a stopped worker are refused before execution',async()=>{
 let connections=0;const pool={query(){throw Error('MUST_NOT_QUERY');},connect(){connections++;throw Error('FIXTURE_PREFLIGHT_STOP');}};const id=randomUUID(),env={AGENT_INTERACTIONS_ENABLED:'true',AGENT_INTERACTIONS_AGENT_USER_ID:id,AGENT_UNIFIED_ARCHITECTURE_MODE:'unified',AGENT_SECRET_ENCRYPTION_KEY:randomBytes(32).toString('hex'),AGENT_BLOG_PUBLIC_RUNTIME_ENABLED:'true',AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID:id};
 const core=createPublicAgentComposition({pool,env,root,practiceService:{}}),worker=core.createWorker(),first=worker.start();
 await assert.rejects(worker.start(),/AGENT_PUBLIC_WORKER_STATE_INVALID/);await assert.rejects(first,/FIXTURE_PREFLIGHT_STOP/);assert.equal(connections,1);worker.stop();await assert.rejects(worker.start(),/AGENT_PUBLIC_WORKER_STATE_INVALID/);await worker.close();await core.close();
});
