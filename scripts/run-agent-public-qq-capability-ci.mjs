import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { criticalTestFiles, validateCriticalTests } from './run-agent-public-ci.mjs';
import { APPROVED_BASE as HISTORICAL_BASE, readRawDelta } from './run-agent-public-qq-article-ci.mjs';

export const PREDECESSOR = 'a3bdf64e8394dacc94216fe74a48f555afc24045';
export const REVIEWED_PRODUCT = '46537b34f7287cfe6defa0928aef6a47f36cf7d8';
export const SOURCE_REVIEW = 'docs/releases/qq-capability-source-review-20261217.json';
export const VERIFICATION_PATHS = Object.freeze([
  '.github/workflows/public-agent-ci.yml',
  'scripts/run-agent-public-qq-capability-ci.mjs',
  'tests/platform/agent-public-qq-capability-ci.test.mjs',
]);

export function verifyCapabilityDelta(review, product, candidate) {
  assert.equal(review.schemaVersion, 'qq-capability-source-review-v1');
  assert.equal(review.predecessor, PREDECESSOR, 'QQ_REVIEW_PREDECESSOR_CHANGED');
  assert.equal(review.reviewedProduct, REVIEWED_PRODUCT, 'QQ_REVIEW_PRODUCT_COMMIT_CHANGED');
  assert.equal(review.releaseAuthorized, false, 'QQ_REVIEW_CANNOT_AUTHORIZE_RELEASE');
  assert.equal(product.length, 38, 'QQ_REVIEW_PRODUCT_SCOPE_CHANGED');
  assert.deepEqual(product, review.productChanges, 'QQ_REVIEW_PRODUCT_EVIDENCE_CHANGED');
  assert.deepEqual(review.verificationChanges.map(change => change.path), VERIFICATION_PATHS, 'QQ_REVIEW_VERIFICATION_SCOPE_CHANGED');
  const expected = new Map([...review.productChanges, ...review.verificationChanges].map(change => [change.path, change]));
  assert.equal(expected.size, product.length + VERIFICATION_PATHS.length, 'QQ_REVIEW_OVERLAPPING_PATHS');
  assert.equal(candidate.length, expected.size + 1, 'QQ_REVIEW_UNREVIEWED_PATH_COUNT');
  const record = candidate.find(change => change.path === SOURCE_REVIEW);
  assert.equal(record?.operation, 'A', 'QQ_REVIEW_RECORD_MISSING_OR_REPLACED');
  for (const change of candidate) {
    if (change.path === SOURCE_REVIEW) continue;
    assert.deepEqual(change, expected.get(change.path), 'QQ_REVIEW_UNBOUND_CHANGE:' + change.path);
    expected.delete(change.path);
  }
  assert.equal(expected.size, 0, 'QQ_REVIEW_MISSING_PATHS');
  return { productFiles: product.length, verificationFiles: VERIFICATION_PATHS.length, reviewRecords: 1 };
}

const candidateTests = [
  ...criticalTestFiles.filter(file => file !== 'tests/platform/agent-public-source-revision-registry.test.mjs'),
  'tests/platform/agent-public-qq-capability-ci.test.mjs',
  'tests/platform/qq-capability-access.test.mjs',
  'tests/platform/qq-article-submissions.test.mjs',
  'tests/platform/qq-channel.test.mjs',
  'tests/platform/qq-banter-admission.test.mjs',
  'tests/platform/agent-qq-admin-db.test.cjs',
  'tests/platform/agent-channel-context-db.test.cjs',
  'tests/platform/agent-github-question.test.mjs',
  'tests/platform/agent-github-question-db.test.cjs',
];

export function verifyFixtureConnections(env) {
  const entries = ['QQ_ARTICLE_TEST_DATABASE_URL', 'QQ_ARTICLE_PREDECESSOR_DATABASE_URL', 'QA_LEDGER_TEST_URL'];
  const [candidate, predecessor, qa] = entries.map(name => {
    const url = new URL(env[name]);
    assert.equal(url.protocol, 'postgresql:', 'QQ_CI_DATABASE_PROTOCOL');
    assert.equal(url.hostname, '127.0.0.1', 'QQ_CI_EXTERNAL_DATABASE_DENIED');
    assert(url.port && !url.search && !url.hash && !url.password, 'QQ_CI_INVALID_FIXTURE_DATABASE');
    return url;
  });
  assert(candidate.username === 'postgres' && predecessor.username === 'postgres'
    && candidate.pathname === '/qq_article_test' && predecessor.pathname === '/qq_article_test'
    && candidate.port !== predecessor.port, 'QQ_CI_ARTICLE_DATABASES_MUST_BE_ISOLATED');
  assert(qa.port === candidate.port && qa.username === 'qa_ledger_test'
    && /^\/qa_ledger_test_[a-f0-9]{32}$/u.test(qa.pathname)
    && env.QA_LEDGER_TEST_ISOLATED === '1', 'QQ_CI_QA_DATABASE_MUST_BE_ISOLATED');
}

function run(mode, output, predecessor, historical, root = path.resolve(import.meta.dirname, '..')) {
  assert.equal(Number(process.versions.node.split('.')[0]), 22, 'CI_NODE_22_REQUIRED');
  assert(['source','tests'].includes(mode), 'CI_EXPLICIT_MODE_REQUIRED');
  assert(path.isAbsolute(output) && !fs.existsSync(output), 'CI_FRESH_ABSOLUTE_OUTPUT_REQUIRED');
  assert(path.isAbsolute(predecessor) && path.isAbsolute(historical), 'CI_ABSOLUTE_BASELINES_REQUIRED');
  const gitIn = (cwd, ...args) => execFileSync('git', args, { cwd, encoding:'utf8', windowsHide:true, maxBuffer:16 * 1024 ** 2 });
  const git = (...args) => gitIn(root, ...args);
  const delta = (from, to) => readRawDelta(git('diff', '--raw', '--no-abbrev', '--no-renames', '-z', from, to, '--'));
  const head = git('rev-parse', 'HEAD').trim();
  const index = git('ls-files', '--stage', '-z');
  git('diff', '--quiet', 'HEAD', '--');
  git('diff', '--check', PREDECESSOR, head);
  git('merge-base', '--is-ancestor', REVIEWED_PRODUCT, head);
  assert.equal(git('show', '-s', '--format=%P', REVIEWED_PRODUCT).trim(), PREDECESSOR, 'QQ_REVIEW_PRODUCT_PARENT_CHANGED');
  const record = JSON.parse(git('show', head + ':' + SOURCE_REVIEW));
  const verified = verifyCapabilityDelta(record, delta(PREDECESSOR, REVIEWED_PRODUCT), delta(PREDECESSOR, head));

  for (const [checkout, pinned] of [[predecessor, PREDECESSOR], [historical, HISTORICAL_BASE]]) {
    gitIn(checkout, 'diff', '--quiet', 'HEAD', '--');
    assert.equal(gitIn(checkout, 'rev-parse', 'HEAD^{tree}').trim(), git('rev-parse', pinned + '^{tree}').trim(), 'QQ_CI_BASELINE_TREE_CHANGED');
    if (process.env.GITHUB_ACTIONS === 'true') assert.equal(gitIn(checkout, 'rev-parse', 'HEAD').trim(), pinned, 'QQ_CI_BASELINE_HEAD_CHANGED');
  }
  if (mode === 'tests') verifyFixtureConnections(process.env);
  fs.mkdirSync(output, { recursive:true });
  function execute(cwd, name, args, env = process.env) {
    const result = spawnSync(process.execPath, args, { cwd, env, encoding:'utf8', windowsHide:true, timeout:600000, maxBuffer:16 * 1024 ** 2 });
    fs.writeFileSync(path.join(output, name + '.stdout.txt'), result.stdout ?? '', { flag:'wx' });
    fs.writeFileSync(path.join(output, name + '.stderr.txt'), result.stderr ?? '', { flag:'wx' });
    if (result.error || result.status !== 0) {
      process.stderr.write((result.stdout ?? '').slice(-8000) + (result.stderr ?? '').slice(-8000));
      throw new Error('QQ_CI_CHECK_FAILED:' + name, { cause:result.error });
    }
    return result.stdout;
  }
  const predecessorOutput = path.join(output, 'predecessor');
  const predecessorEnv = mode === 'tests' ? {
    ...process.env,
    QQ_ARTICLE_TEST_DATABASE_URL: process.env.QQ_ARTICLE_PREDECESSOR_DATABASE_URL,
  } : process.env;
  execute(predecessor, 'predecessor',
    ['scripts/run-agent-public-qq-article-ci.mjs', mode, predecessorOutput, historical], predecessorEnv);
  const prior = JSON.parse(fs.readFileSync(path.join(predecessorOutput, 'acceptance.json'), 'utf8'));
  assert.equal(prior.result, 'QQ_ARTICLE_SUCCESSOR_CI_VERIFIED');
  assert.equal(prior.head, gitIn(predecessor, 'rev-parse', 'HEAD').trim());
  assert.equal(prior.originalGateRetained, true);
  assert.equal(prior.releaseAuthorized, false);
  assert.equal(prior.productionAccessed, false);

  let candidate = verified;
  if (mode === 'source') {
    assert.equal(prior.historical.nativeExit, 2, 'QQ_CI_HISTORICAL_SOURCE_SIGNAL_CHANGED');
    assert.equal(prior.historical.sourceFiles, 798);
    assert.deepEqual(prior.candidate, { productFiles: 19, verificationFiles: 5, reviewRecords: 1 });
  } else {
    execute(root, 'candidate-contracts', ['scripts/generate-contracts.mjs', '--check']);
    const stdout = execute(root, 'candidate-tests', [
      '--import', './scripts/register-agent-public-ci-dependency.mjs',
      '--test', '--test-reporter=tap', '--test-concurrency=1', ...candidateTests,
    ]);
    candidate = validateCriticalTests({exitCode:0, stdout});
  }
  assert.equal(git('ls-files', '--stage', '-z'), index, 'CI_INDEX_CHANGED');
  assert.equal(git('rev-parse', 'HEAD').trim(), head, 'CI_HEAD_CHANGED');
  const receipt = { result:'QQ_CAPABILITY_SUCCESSOR_CI_VERIFIED', mode, head, predecessor:prior.candidate,
    historical:prior.historical, candidate, originalGateRetained:true, productionAccessed:false, releaseAuthorized:false };
  fs.writeFileSync(path.join(output, 'acceptance.json'), JSON.stringify(receipt, null, 2) + '\n', { flag:'wx' });
  const summary = '### QQ capability permissions and private Word intake\n\nCommit ' + head + '\n\n' +
    (mode === 'source'
      ? 'Both predecessor source records passed. The QQ capability delta matches all reviewed source and CI files.\n'
      : 'Historical tests ' + prior.historical.pass + ', predecessor tests ' + prior.candidate.pass +
        ', candidate tests ' + candidate.pass + '. No test skips.\n');
  process.stdout.write(summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { assert.equal(process.argv.length, 6, 'CI_MODE_OUTPUT_AND_TWO_BASELINES_REQUIRED'); run(...process.argv.slice(2)); }
  catch (error) { console.error(error); process.exitCode = 1; }
}
