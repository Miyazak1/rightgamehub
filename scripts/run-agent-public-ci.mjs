// The runner installs nothing. Tests import the real pg driver prepared in a
// temporary dependency directory; no database connection or host operation runs.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync, execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export const criticalTestFiles = Object.freeze([
  'tests/platform/agent-public-component-admissions.test.mjs',
  'tests/platform/agent-public-source-revision-registry.test.mjs',
  'tests/platform/agent-public-host-barrier.test.mjs',
  'tests/platform/agent-public-controlled-handover.test.mjs',
  'tests/platform/agent-memory-readonly.test.mjs',
  'tests/platform/agent-memory-lifecycle.test.mjs',
  'tests/platform/agent-shared-conversation.test.mjs',
  'tests/platform/agent-context-v2.test.mjs',
  'tests/platform/agent-banter-contracts.test.mjs',
  'tests/platform/agent-public-ci.test.mjs',
]);

export function validateCriticalTests({exitCode, stdout}) {
  assert.equal(exitCode, 0, 'CI_CRITICAL_TEST_COMMAND_FAILED');
  const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped'].map(key => {
    const match = stdout.match(new RegExp('^# ' + key + ' (\\d+)\\s*$', 'm'));
    assert(match, 'CI_TEST_TOTAL_MISSING:' + key);
    return [key, Number(match[1])];
  }));
  assert(counts.tests > 0 && counts.tests === counts.pass, 'CI_INCOMPLETE_TEST_COVERAGE');
  for (const key of ['fail', 'cancelled', 'skipped']) assert.equal(counts[key], 0, 'CI_TEST_NOT_PASSED:' + key);
  return counts;
}

export function validateSourceBoundary({exitCode, receipt, expected}) {
  assert.equal(exitCode, 2, 'CI_SOURCE_GATE_UNEXPECTED_NATIVE_EXIT');
  assert.equal(receipt.result, 'STRICT_NONPAPER_BOUNDARY_VERIFIED_INTEGRATION_BLOCKED');
  assert.equal(receipt.candidateHead, expected.head, 'CI_SOURCE_WRONG_CANDIDATE');
  assert.equal(receipt.main, expected.main, 'CI_SOURCE_BASELINE_CHANGED');
  assert.equal(receipt.source, expected.source, 'CI_SOURCE_ORIGIN_CHANGED');
  assert.equal(receipt.sourceFilesVerified, 798, 'CI_SOURCE_SCOPE_CHANGED');
  assert.equal(receipt.originalMigrationFilesUnchanged, 69, 'CI_ORIGINAL_MIGRATIONS_CHANGED');
  assert.equal(receipt.excludedMigrationFiles, 11, 'CI_EXCLUDED_SCOPE_CHANGED');
  assert.equal(receipt.unexpectedChangedFiles, 0, 'CI_UNREVIEWED_FILES_PRESENT');
  assert.equal(receipt.migrationGuardRetained, true, 'CI_MIGRATION_GUARD_CHANGED');
  assert.match(receipt.migrationFailure, /migration sequence gap at 0154/);
  for (const key of ['readyToMerge', 'readyToDeploy', 'onlineTouched', 'servicesRestarted', 'modelsInvoked', 'oldTasksRetried']) {
    assert.equal(receipt[key], false, 'CI_SOURCE_SCOPE_OR_AUTHORITY_CHANGED:' + key);
  }
  return {nativeExit: exitCode, sourceFiles: 798, sourceOnly: true, integrationAcceptanceGranted: false};
}

function summary(lines) {
  const text = lines.join('\n') + '\n';
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}

export function runPublicAgentCi({mode, directory, root = path.resolve(import.meta.dirname, '..')}) {
  assert.equal(Number(process.versions.node.split('.')[0]), 22, 'CI_NODE_22_REQUIRED');
  assert(['tests', 'source'].includes(mode), 'CI_EXPLICIT_MODE_REQUIRED');
  assert(path.isAbsolute(directory) && !fs.existsSync(directory), 'CI_FRESH_ABSOLUTE_OUTPUT_REQUIRED');
  fs.mkdirSync(directory, {recursive: true});
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', windowsHide: true});
  const head = git('rev-parse', 'HEAD').trim();
  const before = git('ls-files', '--stage', '-z');
  const records = [];
  function run(name, args) {
    const result = spawnSync(process.execPath, args, {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 16 * 1024 ** 2,
    });
    fs.writeFileSync(path.join(directory, name + '.stdout.txt'), result.stdout ?? '', {flag: 'wx'});
    fs.writeFileSync(path.join(directory, name + '.stderr.txt'), result.stderr ?? '', {flag: 'wx'});
    assert(!result.error && !result.signal, 'CI_CHILD_COMMAND_UNCERTAIN:' + name);
    records.push({name, exitCode: result.status});
    if (result.status !== 0 && !(name === 'source' && result.status === 2)) {
      process.stderr.write((result.stdout ?? '').slice(-6000) + (result.stderr ?? '').slice(-6000));
    }
    return result;
  }
  let evidence;
  if (mode === 'tests') {
    assert.equal(run('contracts', ['scripts/generate-contracts.mjs', '--check']).status, 0, 'CI_CONTRACTS_STALE');
    const tests = run('tests', ['--import', './scripts/register-agent-public-ci-dependency.mjs',
      '--test', '--test-concurrency=1', ...criticalTestFiles]);
    evidence = validateCriticalTests({exitCode: tests.status, stdout: tests.stdout});
    summary(['### Public contracts and critical tests', `Commit: \`${head}\``,
      `${evidence.pass}/${evidence.tests} passed; no skipped tests.`,
      'Unit/contract scope only; no real QQ/model, database, service or release operation.']);
  } else {
    const plan = JSON.parse(fs.readFileSync(path.join(root, 'docs/releases/agent-main-nonpaper-split-20261203.json')));
    const child = run('source', ['scripts/verify-agent-main-nonpaper-candidate.mjs', '--plan',
      'docs/releases/agent-main-nonpaper-split-20261203.json', '--out-dir', path.join(directory, 'boundary')]);
    assert.equal(child.status, 2, 'CI_SOURCE_GATE_UNEXPECTED_NATIVE_EXIT');
    const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'boundary/acceptance.json')));
    evidence = validateSourceBoundary({exitCode: child.status, receipt, expected: {head, main: plan.main, source: plan.source}});
    summary(['### Exact source boundary — source only', `Commit: \`${head}\``,
      'Native exit: **2** — STRICT_NONPAPER_BOUNDARY_VERIFIED_INTEGRATION_BLOCKED.',
      '798 sources verified; 69 original migrations unchanged; 11 excluded; 0 unreviewed files.',
      '**This check does not grant full integration, merge or production release acceptance.**']);
  }
  assert.equal(git('ls-files', '--stage', '-z'), before, 'CI_INDEX_CHANGED');
  assert.equal(git('rev-parse', 'HEAD').trim(), head, 'CI_HEAD_CHANGED');
  const result = {result: 'PUBLIC_AGENT_CI_SCOPE_VERIFIED', mode, head, records, evidence,
    realQQCalls: 0, realModelCalls: 0, databaseConnections: 0, servicesRestarted: false,
    oldTasksRetried: false, releaseApprovalGranted: false};
  fs.writeFileSync(path.join(directory, 'acceptance.json'), JSON.stringify(result, null, 2) + '\n', {flag: 'wx'});
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    assert.equal(process.argv.length, 4, 'CI_EXPLICIT_MODE_AND_OUTPUT_REQUIRED');
    runPublicAgentCi({mode: process.argv[2], directory: process.argv[3]});
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
