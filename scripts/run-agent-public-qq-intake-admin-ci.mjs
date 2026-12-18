import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateCriticalTests } from './run-agent-public-ci.mjs';
import { readRawDelta } from './run-agent-public-qq-article-ci.mjs';
import { verifyFixtureConnections } from './run-agent-public-qq-capability-ci.mjs';

export const BASE = 'bec3b833e482ce94093110b68220201363d4a9b6';
export const PRODUCT = 'a5c4b054d8bd70b5aaf6514caad72de3cc6b871c';
export const RECORD = 'docs/releases/qq-intake-admin-source-review.json';
const verificationPaths = [
  '.github/workflows/public-agent-ci.yml',
  'scripts/run-agent-public-qq-intake-admin-ci.mjs',
];
const tests = [
  'tests/platform/qq-capability-access.test.mjs',
  'tests/platform/qq-article-submissions.test.mjs',
  'tests/platform/agent-qq-admin-db.test.cjs',
  'tests/platform/agent-plugin-admin-db.test.cjs',
  'tests/platform/agent-github-question.test.mjs',
  'tests/platform/agent-github-question-db.test.cjs',
];

export function verifyIntakeDelta(review, product, candidate) {
  assert.equal(review.schemaVersion, 'qq-intake-admin-source-review-v1');
  assert.equal(review.predecessor, BASE);
  assert.equal(review.reviewedProduct, PRODUCT);
  assert.equal(review.productionAccessed, false);
  assert.equal(review.releaseAuthorized, false);
  assert.equal(product.length, 22, 'QQ_INTAKE_PRODUCT_SCOPE_CHANGED');
  assert.deepEqual(product, review.productChanges, 'QQ_INTAKE_PRODUCT_RECORD_MISMATCH');
  assert.deepEqual(review.verificationChanges.map(change => change.path), verificationPaths);
  const expected = new Map([...product, ...review.verificationChanges].map(change => [change.path, change]));
  assert.equal(expected.size, product.length + verificationPaths.length, 'QQ_INTAKE_OVERLAPPING_PATHS');
  assert.equal(candidate.length, expected.size + 1, 'QQ_INTAKE_UNREVIEWED_PATH_COUNT');
  assert.equal(candidate.find(change => change.path === RECORD)?.operation, 'A', 'QQ_INTAKE_RECORD_MISSING');
  for (const change of candidate) {
    if (change.path === RECORD) continue;
    assert.deepEqual(change, expected.get(change.path), 'QQ_INTAKE_UNBOUND_CHANGE:' + change.path);
    expected.delete(change.path);
  }
  assert.equal(expected.size, 0, 'QQ_INTAKE_MISSING_PATHS');
  return { productFiles: product.length, verificationFiles: verificationPaths.length, reviewRecords: 1 };
}

function run(mode, output, capability, article, historical) {
  assert.equal(Number(process.versions.node.split('.')[0]), 22, 'CI_NODE_22_REQUIRED');
  assert(['source', 'tests'].includes(mode), 'CI_EXPLICIT_MODE_REQUIRED');
  assert(path.isAbsolute(output) && !fs.existsSync(output), 'CI_FRESH_ABSOLUTE_OUTPUT_REQUIRED');
  assert([capability, article, historical].every(value => path.isAbsolute(value)), 'CI_ABSOLUTE_BASELINES_REQUIRED');
  const root = path.resolve(import.meta.dirname, '..');
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 ** 2 });
  const delta = (from, to) => readRawDelta(git(root, 'diff', '--raw', '--no-abbrev', '--no-renames', '-z', from, to, '--'));
  const head = git(root, 'rev-parse', 'HEAD').trim();
  const index = git(root, 'ls-files', '--stage', '-z');
  git(root, 'diff', '--quiet', 'HEAD', '--');
  git(root, 'diff', '--check', BASE, head);
  git(root, 'merge-base', '--is-ancestor', PRODUCT, head);
  assert.equal(git(root, 'show', '-s', '--format=%P', PRODUCT).trim(), BASE);
  const review = JSON.parse(git(root, 'show', head + ':' + RECORD));
  const scope = verifyIntakeDelta(review, delta(BASE, PRODUCT), delta(BASE, head));
  assert.equal(git(capability, 'rev-parse', 'HEAD').trim(), BASE);
  git(capability, 'diff', '--quiet', 'HEAD', '--');

  const candidateEnv = {
    ...process.env,
    QQ_ARTICLE_TEST_DATABASE_URL: process.env.QQ_INTAKE_TEST_DATABASE_URL,
    QA_LEDGER_TEST_URL: process.env.QQ_INTAKE_QA_DATABASE_URL,
  };
  if (mode === 'tests') {
    verifyFixtureConnections(process.env);
    verifyFixtureConnections(candidateEnv);
    assert.notEqual(new URL(candidateEnv.QQ_ARTICLE_TEST_DATABASE_URL).port,
      new URL(process.env.QQ_ARTICLE_TEST_DATABASE_URL).port, 'QQ_INTAKE_CANDIDATE_DATABASE_MUST_BE_ISOLATED');
  }
  fs.mkdirSync(output, { recursive: true });
  function execute(cwd, name, args, env = process.env) {
    const result = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 16 * 1024 ** 2 });
    fs.writeFileSync(path.join(output, name + '.stdout.txt'), result.stdout ?? '', { flag: 'wx' });
    fs.writeFileSync(path.join(output, name + '.stderr.txt'), result.stderr ?? '', { flag: 'wx' });
    if (result.error || result.status !== 0) {
      process.stderr.write((result.stdout ?? '').slice(-12000) + (result.stderr ?? '').slice(-8000));
      throw new Error('QQ_INTAKE_CI_CHECK_FAILED:' + name, { cause: result.error });
    }
    return result.stdout;
  }
  const previousOutput = path.join(output, 'capability');
  execute(capability, 'capability', ['scripts/run-agent-public-qq-capability-ci.mjs', mode, previousOutput, article, historical]);
  const previous = JSON.parse(fs.readFileSync(path.join(previousOutput, 'acceptance.json'), 'utf8'));
  assert.equal(previous.result, 'QQ_CAPABILITY_SUCCESSOR_CI_VERIFIED');
  assert.equal(previous.head, BASE);
  assert.equal(previous.originalGateRetained, true);
  assert.equal(previous.releaseAuthorized, false);
  assert.equal(previous.productionAccessed, false);

  let candidate = scope;
  if (mode === 'tests') {
    execute(root, 'contracts', ['scripts/generate-contracts.mjs', '--check']);
    const stdout = execute(root, 'candidate', [
      '--import', './scripts/register-agent-public-ci-dependency.mjs',
      '--test', '--test-reporter=tap', '--test-concurrency=1', ...tests,
    ], candidateEnv);
    candidate = validateCriticalTests({ exitCode: 0, stdout });
  }
  assert.equal(git(root, 'ls-files', '--stage', '-z'), index, 'CI_INDEX_CHANGED');
  assert.equal(git(root, 'rev-parse', 'HEAD').trim(), head, 'CI_HEAD_CHANGED');
  const receipt = { result: 'QQ_INTAKE_ADMIN_CI_VERIFIED', mode, head, scope, candidate,
    predecessor: previous.candidate, historical: previous.historical,
    originalGateRetained: true, productionAccessed: false, releaseAuthorized: false };
  fs.writeFileSync(path.join(output, 'acceptance.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  const summary = '### Word submission intake controls\n\nCommit ' + head + '\n\n' +
    (mode === 'source' ? 'Pinned predecessor gates and every changed blob match the review records.\n'
      : 'Predecessor tests: ' + previous.candidate.pass + '. Candidate tests: ' + candidate.pass + ', including PR #14 database upgrade.\n');
  process.stdout.write(summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    assert.equal(process.argv.length, 7, 'CI_MODE_OUTPUT_AND_THREE_BASELINES_REQUIRED');
    run(...process.argv.slice(2));
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
