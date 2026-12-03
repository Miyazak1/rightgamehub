import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), argv = process.argv.slice(2);
const focused=argv[2]==='--focus'&&argv[3]==='lifecycle';
const channelFocused=argv[2]==='--focus'&&argv[3]==='banter-channel';
const packaged=argv[2]==='--image'&&/^sha256:[a-f0-9]{64}$/.test(argv[3]??'');
if ((argv.length!==(focused||channelFocused||packaged?4:2)) || argv[0] !== '--out-dir') throw Error('EXPLICIT_OUT_DIR_REQUIRED');
const channelSuite=true;
const out = path.resolve(argv[1]); if (fs.existsSync(out)) throw Error('FRESH_OUTPUT_DIRECTORY_REQUIRED');
fs.mkdirSync(out, { recursive: true });
const owner = 'agent-memory-lifecycle-' + randomBytes(16).toString('hex'), database = 'qa_ledger_test_' + randomBytes(16).toString('hex'), password = randomBytes(20).toString('hex');
const pgImage = 'sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe';
const nodeImage = packaged?argv[3]:'sha256:0bd01de2df9ebae386cd5636f2a2f4282e2250bb917ed88fda90c4ab65a89459';
const tests = ['tests/platform/agent-context-v2.test.mjs', 'tests/platform/agent-context-v2-db.test.cjs',
  'tests/platform/agent-memory-readonly.test.mjs', 'tests/platform/agent-memory-readonly-db.test.cjs',
  'tests/platform/agent-interaction.test.mjs', 'tests/platform/agent-interaction-db.test.cjs',
  'tests/platform/platform-assistant.test.cjs', 'tests/platform/agent-editorial-memory.test.cjs', 'tests/platform/agent-research-evidence-contract.test.cjs'];
if(channelSuite)tests.push('tests/platform/agent-channel-context.test.mjs','tests/platform/agent-channel-context-db.test.cjs','tests/platform/qq-channel.test.mjs','tests/platform/agent-qq-channel-db.test.cjs','tests/platform/qq-channel-plugin.test.mjs','tests/platform/qq-policy-read.test.mjs','tests/platform/agent-qq-admin-db.test.cjs','tests/platform/qq-plugin-stability.test.mjs','tests/platform/qq-password-login.test.cjs');
const sources = ['apps/api/src/agent-context-service.mjs', 'apps/api/src/agent-context-conversation.mjs', 'apps/api/src/agent-message-envelope.mjs',
  'apps/api/src/agent-interaction-conversation.mjs', 'apps/api/src/platform-assistant.mjs', 'apps/api/src/agent-memory-readonly.mjs',
  'apps/api/src/agent-memory-readonly-contracts.mjs', 'apps/api/src/agent-memory-readonly-adapters.mjs', 'apps/api/src/agent-memory-readonly-transaction.mjs',
  'scripts/verify-agent-unified-architecture-local.mjs', ...tests];
if(channelSuite)sources.push('apps/api/src/agent-channel-message-contracts.mjs','apps/api/src/agent-channel-context-protocol.mjs','apps/api/src/agent-channel-message-service.mjs','apps/api/src/agent-channel-message-routes.mjs',
 'apps/qq-channel/src/message-context.mjs','apps/qq-channel/src/repository.mjs','apps/qq-channel/src/service.mjs','apps/qq-channel/src/agent-bridge.mjs','apps/qq-channel/src/onebot.mjs','apps/qq-channel/src/plugins/qq/runtime.mjs','apps/qq-channel/src/control-store.mjs','apps/qq-channel/src/control-server.mjs','apps/api/src/qq-admin-protocol.mjs','apps/api/src/agent-qq-admin-service.mjs');
tests.push('tests/platform/agent-memory-lifecycle.test.mjs','tests/platform/agent-memory-lifecycle-db.test.cjs');
sources.push('apps/api/migrations/0167_agent_memory_lifecycle.sql','apps/api/src/agent-memory-management-contracts.mjs','apps/api/src/agent-memory-management-service.mjs','apps/api/src/agent-memory-command-execution.mjs','apps/api/src/agent-memory-management-routes.mjs','apps/api/src/agent-memory-governed-context.mjs','tests/platform/agent-memory-lifecycle.test.mjs','tests/platform/agent-memory-lifecycle-db.test.cjs');
sources.push(...["apps/api/src/agent-memory-web-access.mjs","apps/api/src/agent-unified-tool-invocation.mjs","apps/api/src/agent-unified-architecture.mjs","tests/platform/support/agent-unified-architecture-cases.cjs","packages/platform-api-client/src/agent-memory.mjs","packages/platform-api-client/src/index.mjs","packages/platform-api-client/src/practice.mjs","packages/platform-client/src/AgentMemoryManager.jsx","packages/platform-client/src/AgentMemoryManager.css","packages/platform-client/src/PlatformAssistant.jsx","packages/platform-client/src/AgentAdmin.jsx"]);
if(focused)tests.splice(0,tests.length,'tests/platform/agent-memory-lifecycle.test.mjs','tests/platform/agent-memory-lifecycle-db.test.cjs');
tests.push('tests/platform/agent-unified-architecture.test.mjs');sources.push('tests/platform/agent-unified-architecture.test.mjs');
sources.push('packages/platform-client/src/App.jsx','tests/browser/agent-memory-management-harness.jsx','scripts/preview-agent-memory-management-local.mjs');
tests.push('tests/platform/agent-production-entry.test.mjs');
tests.push('tests/platform/agent-production-release.test.mjs');sources.push('tests/platform/agent-production-release.test.mjs','scripts/agent-production-entry-window.mjs','scripts/migrate-agent-memory-only.mjs','scripts/agent-production-entry-release-plan.mjs');
tests.push('tests/platform/agent-memory-migration-db.test.cjs');sources.push('tests/platform/agent-memory-migration-db.test.cjs');
sources.push('tests/platform/agent-production-entry.test.mjs','apps/api/src/agent-memory-chat-control.mjs','apps/api/src/agent-interaction-config.mjs','apps/api/src/agent-interaction-bootstrap.mjs','apps/api/src/agent-interaction-bootstrap-cli.mjs','apps/api/src/agent-interaction-runtime.mjs','apps/api/src/agent-interaction-worker-cli.mjs','apps/api/src/runtime.mjs','apps/api/src/app.mjs');
sources.push('apps/api/src/agent-interaction-entry-authority.mjs','apps/api/src/agent-interaction-tool-contracts.mjs','apps/api/src/agent-runtime-repository.mjs','apps/api/src/agent-runtime-policy-service.mjs','apps/api/src/agent-interaction-service.mjs','tests/platform/support/agent-production-permission-cases.cjs');
tests.push('tests/platform/agent-shared-conversation.test.mjs');sources.push(...["apps/api/migrations/0168_agent_shared_conversations.sql","apps/api/src/agent-shared-session-contracts.mjs","apps/api/src/agent-shared-session-service.mjs","apps/api/src/agent-shared-session-control.mjs","apps/api/src/agent-shared-session-routes.mjs","apps/api/src/agent-conversation-summary.mjs","apps/api/src/agent-conversation-projection-service.mjs","apps/api/src/agent-common-conversation-context.mjs","apps/api/src/agent-memory-governed-context.mjs","apps/api/src/agent-interaction-repository.mjs","tests/platform/support/agent-shared-conversation-cases.cjs","tests/platform/agent-shared-conversation.test.mjs"]);
sources.push('packages/platform-api-client/src/agent-sessions.mjs','packages/platform-client/src/AgentSessionManager.jsx','packages/platform-client/src/AgentSessionManager.css');
sources.push('apps/api/src/agent-conversation-task-context.mjs','tests/browser/agent-session-management-harness.jsx','scripts/preview-agent-session-management-local.mjs');
const coreTests=focused||channelFocused?[]:['tests/platform/agent-runtime-foundation.test.cjs','tests/platform/agent-runtime-foundation-db.test.cjs','tests/platform/agent-tool-gateway.test.cjs','tests/platform/agent-tool-gateway-db.test.cjs','tests/platform/agent-runtime-worker.test.cjs','tests/platform/agent-provider-gateway.test.cjs'];sources.push(...coreTests);
tests.push('tests/platform/agent-banter-contracts.test.mjs','tests/platform/agent-plugin-host.test.mjs','tests/platform/qq-banter-admission.test.mjs');
sources.push('tests/platform/agent-banter-contracts.test.mjs','tests/platform/agent-plugin-host.test.mjs','tests/platform/support/agent-banter-cases.cjs','apps/api/migrations/0169_agent_session_modes.sql','apps/api/src/agent-presentation-context.mjs','apps/api/src/agent-plugins/banter/contracts.mjs','apps/api/src/agent-plugins/banter/service.mjs','apps/api/src/agent-plugins/banter/index.mjs','apps/api/src/agent-plugin-catalog.mjs','apps/api/src/agent-plugin-config.mjs','apps/api/src/agent-plugin-host.mjs');
sources.push('tests/platform/qq-banter-admission.test.mjs','apps/api/src/agent-plugin-admin.mjs','packages/platform-client/src/AgentPluginAdmin.jsx');
tests.push('tests/platform/qq-banter-pipeline-db.test.cjs');sources.push('tests/platform/qq-banter-pipeline-db.test.cjs');
if(channelFocused)tests.splice(0,tests.length,'tests/platform/qq-banter-pipeline-db.test.cjs');
const sha = value => createHash('sha256').update(value).digest('hex');
const hashes = () => Object.fromEntries(sources.map(file => [file, sha(fs.readFileSync(path.join(root, file)))]));
const before = hashes(); let created = false;
const docker = args => {
  const r = spawnSync('docker', args, { encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  if (r.error || r.status !== 0) throw Object.assign(Error('ISOLATED_DOCKER_COMMAND_FAILED'), { detail: r.stderr?.slice(-2000) });
  return r.stdout.trim();
};
try {
  for (const image of [pgImage, nodeImage]) docker(['image', 'inspect', image, '--format', '{{.Id}}']);
  docker(['run', '--detach', '--name', owner, '--label', 'mooyu.local.context.owner=' + owner, '--network', 'none', '--memory', '512m',
    '--tmpfs', '/var/lib/postgresql/data:rw', '--env', 'POSTGRES_USER=qa_ledger_test', '--env', 'POSTGRES_DB=' + database, '--env', 'POSTGRES_PASSWORD=' + password, pgImage]);
  created = true;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    const p = spawnSync('docker', ['exec', owner, 'pg_isready', '-h', '127.0.0.1', '-U', 'qa_ledger_test', '-d', database], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    if (p.status === 0) { ready = true; break; }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!ready) throw Error('ISOLATED_DATABASE_NOT_READY');
  // Preserve image-provided workspace dependency links. Binding the complete
  // packages root hides creator-tools/node_modules and breaks full API imports.
  const packageSources=fs.readdirSync(path.join(root,'packages'),{withFileTypes:true}).filter(d=>d.isDirectory()).flatMap(d=>fs.readdirSync(path.join(root,'packages',d.name)).filter(n=>!['node_modules','.runtime'].includes(n)).map(n=>'packages/'+d.name+'/'+n));
  const mounts = (packaged?['tests','scripts','shared','config']:['apps/api/src','apps/api/migrations','apps/qq-channel/src','tests','scripts','shared','config',...packageSources]).flatMap(relative =>
    ['--mount', `type=bind,source=${path.join(root, relative)},target=/app/${relative},readonly`]);
  // Recovery tests intentionally scan the whole database. Keep their fixture
  // database separate from conversation suites instead of weakening assertions
  // or changing historical rows to make the combined suite pass.
  const groups=[{database,tests}];
  if(coreTests.length){const isolated='qa_ledger_test_'+randomBytes(16).toString('hex');docker(['exec',owner,'createdb','-U','qa_ledger_test',isolated]);groups.push({database:isolated,tests:coreTests});}
  const run={status:0,stdout:'',stderr:''};
  for(const group of groups){
    const part=spawnSync('docker', ['run', '--rm', '--name', owner + '-tests', '--label', 'mooyu.local.context.owner=' + owner, '--network', 'container:' + owner,
      '--memory', '1g', '--tmpfs', '/tmp:rw,exec', '--workdir', '/app', ...mounts, '--env', 'QA_LEDGER_TEST_ISOLATED=1',
      '--env', 'QA_LEDGER_TEST_URL=postgresql://qa_ledger_test:'+password+'@127.0.0.1:5432/'+group.database,
      '--entrypoint', 'node', nodeImage, '--test', '--test-concurrency=1', ...group.tests],
    { encoding: 'utf8', timeout: 240000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    run.stdout+=part.stdout??'';run.stderr+=part.stderr??'';
    if(part.error||part.status!==0){run.status=1;break;}
  }
  fs.writeFileSync(path.join(out, 'tests.tap'), run.stdout ?? ''); fs.writeFileSync(path.join(out, 'tests.stderr.txt'), run.stderr ?? '');
  if (run.error || run.status !== 0) { process.stdout.write((run.stdout ?? '').slice(-17000)); throw Error('LOCAL_CONTEXT_ACCEPTANCE_FAILED'); }
  const proofs = (channelFocused?['AGENT_BANTER_CHANNEL_PIPELINE_ACCEPTED']:focused?['AGENT_BANTER_DB_ACCEPTED','AGENT_SHARED_CONVERSATION_LOCAL_ACCEPTED','AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED','AGENT_UNIFIED_ARCHITECTURE_DB_ACCEPTED','AGENT_MEMORY_LIFECYCLE_LOCAL_ACCEPTED']:['AGENT_BANTER_CHANNEL_PIPELINE_ACCEPTED','AGENT_BANTER_DB_ACCEPTED','AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED','AGENT_UNIFIED_ARCHITECTURE_DB_ACCEPTED','AGENT_MEMORY_LIFECYCLE_LOCAL_ACCEPTED','AGENT_CONTEXT_D2_DB_ACCEPTED','AGENT_MEMORY_READONLY_DB_ACCEPTED','AGENT_CHANNEL_CONTEXT_DB_ACCEPTED']).map(result => {
    const line = run.stdout.split('\n').find(line => line.startsWith('# {"result":"' + result + '"'));
    if (!line) throw Error('DATABASE_ACCEPTANCE_PROOF_REQUIRED'); return JSON.parse(line.slice(2));
  });
  if (!/^# fail 0$/m.test(run.stdout) || !/^# skipped 0$/m.test(run.stdout) || JSON.stringify(before) !== JSON.stringify(hashes())) throw Error('FINAL_SOURCE_OR_TEST_PROOF_INVALID');
  // Frozen release sources may differ only in the explicitly audited channel
  // integration and policy-read modules. Native login/recovery stay identical.
  const ledger = JSON.parse(fs.readFileSync(path.join(root, 'docs/releases/non-paper-source-alignment-20261128.json'), 'utf8'));
  const allowed = new Set(['apps/api/src/agent-channel-message-service.mjs','apps/api/src/agent-interaction-conversation.mjs','apps/api/src/platform-assistant.mjs','apps/api/src/agent-context-conversation.mjs',...["packages/platform-api-client/src/agent-memory.mjs","packages/platform-api-client/src/index.mjs","packages/platform-api-client/src/practice.mjs","packages/platform-client/src/AgentMemoryManager.jsx","packages/platform-client/src/AgentMemoryManager.css","packages/platform-client/src/PlatformAssistant.jsx","packages/platform-client/src/AgentAdmin.jsx"]]);
  if(channelSuite)for(const file of ['apps/qq-channel/src/repository.mjs','apps/qq-channel/src/service.mjs','apps/qq-channel/src/agent-bridge.mjs','apps/qq-channel/src/plugins/qq/runtime.mjs','tests/platform/qq-channel-plugin.test.mjs','apps/qq-channel/src/control-store.mjs','apps/qq-channel/src/control-server.mjs','apps/api/src/qq-admin-protocol.mjs','apps/api/src/agent-qq-admin-service.mjs','tests/platform/agent-qq-admin-db.test.cjs'])allowed.add(file);
  for(const file of ['apps/api/src/agent-runtime-repository.mjs','apps/api/src/agent-runtime-policy-service.mjs','apps/api/src/agent-interaction-service.mjs'])allowed.add(file);
  for(const file of ['apps/api/src/agent-interaction-repository.mjs','apps/api/src/agent-memory-readonly-adapters.mjs'])allowed.add(file);
  // D5 adds a bundled opt-in presentation adapter and a versioned unmentioned
  // intake path; default parsing and native login/recovery stay unchanged.
  for(const file of ['apps/api/src/agent-plugin-catalog.mjs','apps/api/src/agent-plugin-config.mjs','apps/api/src/agent-plugin-host.mjs','apps/api/src/agent-plugin-admin.mjs','packages/platform-client/src/AgentPluginAdmin.jsx','apps/qq-channel/src/config.mjs'])allowed.add(file);
  const delta = [];
  for(const file of ['apps/api/src/runtime.mjs','apps/api/src/app.mjs','apps/api/src/agent-interaction-config.mjs','apps/api/src/agent-interaction-bootstrap.mjs','apps/api/src/agent-interaction-bootstrap-cli.mjs','apps/api/src/agent-interaction-runtime.mjs','apps/api/src/agent-interaction-worker-cli.mjs'])allowed.add(file);
  for (const entry of ledger.sourceFiles) {
    const bytes = fs.readFileSync(path.join(root, entry.path));
    const current = sha(entry.normalization === 'lf' ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n')) : bytes);
    if (current !== entry.sha256) { if (!allowed.has(entry.path)) throw Error('UNEXPECTED_FROZEN_SOURCE_CHANGE:' + entry.path); delta.push({ path: entry.path, before: entry.sha256, after: current }); }
  }
  const result = { result: focused||channelFocused?'AGENT_UNIFIED_ARCHITECTURE_FOCUSED_ACCEPTED':'AGENT_UNIFIED_ARCHITECTURE_LOCAL_ACCEPTED', stage:channelFocused?'banter-channel-pipeline':'unified-management-tools-preferences',capturedAt: new Date().toISOString(), sourceSha256: before,
    passedTests: [...run.stdout.matchAll(/^# pass (\d+)$/gm)].reduce((n,m)=>n+Number(m[1]),0), proofs, tests:[...tests,...coreTests], isolatedTestDatabases:groups.length, pgImage, nodeImage,
    frozenSourcesChecked: ledger.sourceFiles.length, intentionalIntegrationDelta: delta, liveServicesTouched: false,
    onlineUpdated: false, oldLiveTasksRetried: false, realProviderCalls: 0, paperSystemsActivated: false,businessSourcesMounted:!packaged };
  fs.writeFileSync(path.join(out, 'acceptance.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({ result: result.result, passedTests: result.passedTests, frozenSourcesChecked: result.frozenSourcesChecked, intentionalIntegrationDelta: delta.map(d => d.path), outputDirectory: out }));
} catch (error) {
  fs.writeFileSync(path.join(out, 'failure.json'), JSON.stringify({ code: error.message, detail: error.detail ?? null }, null, 2)); throw error;
} finally {
  if (created) {
    for (const name of [owner + '-tests', owner]) {
      const probe = spawnSync('docker', ['inspect', name, '--format', '{{index .Config.Labels "mooyu.local.context.owner"}}'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
      if (probe.status === 0) { if (probe.stdout.trim() !== owner) throw Error('TEST_CONTAINER_OWNER_MISMATCH'); docker(['rm', '--force', name]); }
    }
  }
}
