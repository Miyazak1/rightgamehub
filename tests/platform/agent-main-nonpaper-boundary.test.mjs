import test from 'node:test';import assert from 'node:assert/strict';import {paperBoundary} from '../../scripts/verify-agent-main-nonpaper-candidate.mjs';
test('strict split excludes paper-owned paths and mixed imports, APIs, SQL and capability declarations',()=>{
 for(const [file,text]of[
  ['apps/api/src/agent-paper-analysis-tool.mjs',''],
  ['apps/api/migrations/0145_agent_paper_research_extensions.sql',''],
  ['apps/api/src/runtime.mjs',"import {createPaperStudyDurableRuntime} from './paper-study-durable-runtime.mjs'"],
  ['apps/api/src/read-service.mjs','SELECT * FROM agent_paper_parse_assessments'],
  ['apps/api/src/registry.mjs',"const key='research.paper.read'"],
  ['packages/platform-api-client/src/index.mjs',"request('/v1/paper-study/workspaces')"],
  ['packages/platform-client/src/Admin.jsx','<AgentPaperWorkspace/>'],
  ['deploy/compose.yml','command: node paper-study-worker-cli.mjs'],
 ])assert(paperBoundary(file,text),file);
});
test('paper-off safety checks and provenance documentation do not grant paper capability',()=>{
 assert.equal(paperBoundary('apps/api/src/config.mjs',"if(env.PAPER_STUDY_ENABLED!=='false')throw Error('PAPER_MUST_BE_CLOSED')"),null);
 assert.equal(paperBoundary('docs/non-paper-source-alignment.json','{"historicalPath":"agent-paper-worker.mjs"}'),null);
 assert.equal(paperBoundary('apps/api/src/agent-memory-management-service.mjs','const memory = readAuthorizedConversation();'),null);
});
