import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { criticalTestFiles, validateCriticalTests } from './run-agent-public-ci.mjs';

export const APPROVED_BASE = '247588f2e554c59009aaf511109855fd866722bd';
export const REVIEWED_PRODUCT = '4893211affa74e6667b8a5a461edc5bbc62876b5';
export const SOURCE_REVIEW = 'docs/releases/qq-article-submissions-source-review-20261217.json';
export const VERIFICATION_PATHS = Object.freeze([
  '.github/ci/qq-article-submissions/package-lock.json',
  '.github/ci/qq-article-submissions/package.json',
  '.github/workflows/public-agent-ci.yml',
  'scripts/run-agent-public-qq-article-ci.mjs',
  'tests/platform/agent-public-qq-article-ci.test.mjs',
]);

export function readRawDelta(raw) {
  const parts = raw.split('\0');
  assert.equal(parts.pop(), '', 'SOURCE_DELTA_MISSING_DELIMITER');
  assert.equal(parts.length % 2, 0, 'SOURCE_DELTA_MALFORMED');
  const entries = [];
  for (let i = 0; i < parts.length; i += 2) {
    const [, previousMode, mode, previousBlob, blob, operation] =
      /^:(000000|100644) (100644) ([a-f0-9]{40}) ([a-f0-9]{40}) ([AM])$/u.exec(parts[i]) ?? [];
    const file = parts[i + 1];
    assert(mode && /^[A-Za-z0-9._/-]+$/u.test(file) && !file.split('/').some(part => !part || part === '.' || part === '..'),
      'SOURCE_DELTA_UNSUPPORTED_ENTRY');
    assert.notEqual(blob, '0'.repeat(40), 'SOURCE_DELTA_MISSING_BLOB');
    assert.equal(previousMode === '000000' && previousBlob === '0'.repeat(40), operation === 'A', 'SOURCE_DELTA_INVALID_OPERATION');
    assert.equal(previousMode, operation === 'A' ? '000000' : '100644', 'SOURCE_DELTA_INVALID_PREVIOUS_MODE');
    entries.push({ path: file, operation, previousBlob, blob });
  }
  assert.equal(new Set(entries.map(entry => entry.path)).size, entries.length, 'SOURCE_DELTA_DUPLICATE_PATH');
  return entries.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export function verifyReviewDelta(review, product, candidate) {
  assert.equal(review.schemaVersion, 'qq-article-submissions-source-review-v1');
  assert.equal(review.approvedBase, APPROVED_BASE, 'SOURCE_REVIEW_WRONG_BASE');
  assert.equal(review.reviewedProduct, REVIEWED_PRODUCT, 'SOURCE_REVIEW_WRONG_PRODUCT');
  assert.equal(review.productionAccessed, false, 'SOURCE_REVIEW_CANNOT_AUTHORIZE_OPERATIONS');
  assert.equal(review.releaseAuthorized, false, 'SOURCE_REVIEW_CANNOT_AUTHORIZE_RELEASE');
  assert.equal(product.length, 19, 'SOURCE_REVIEW_WRONG_PRODUCT_SCOPE');
  assert.deepEqual(product, review.productChanges, 'SOURCE_REVIEW_PRODUCT_EVIDENCE_CHANGED');
  assert.deepEqual(review.verificationChanges.map(change => change.path), VERIFICATION_PATHS, 'SOURCE_REVIEW_WRONG_VERIFICATION_SCOPE');
  const expected = new Map([...review.productChanges, ...review.verificationChanges].map(change => [change.path, change]));
  assert.equal(expected.size, 24, 'SOURCE_REVIEW_OVERLAPPING_PATHS');
  assert.equal(candidate.length, expected.size + 1, 'SOURCE_REVIEW_UNREVIEWED_PATH_COUNT');
  for (const change of candidate) {
    if (change.path === SOURCE_REVIEW) {
      assert.equal(change.operation, 'A', 'SOURCE_REVIEW_REPLACED_EXISTING_RECORD');
      continue;
    }
    assert.deepEqual(change, expected.get(change.path), 'SOURCE_REVIEW_UNBOUND_CHANGE:' + change.path);
    expected.delete(change.path);
  }
  assert.equal(expected.size, 0, 'SOURCE_REVIEW_MISSING_CANDIDATE_PATHS');
  return { productFiles: product.length, verificationFiles: VERIFICATION_PATHS.length, reviewRecords: 1 };
}

const historicalRegistryTest = 'tests/platform/agent-public-source-revision-registry.test.mjs';
const candidateTests = [
  ...criticalTestFiles.filter(file => file !== historicalRegistryTest),
  'tests/platform/agent-public-qq-article-ci.test.mjs',
  'tests/platform/qq-article-submissions.test.mjs',
  'tests/platform/qq-channel-plugin.test.mjs',
  'tests/platform/qq-channel.test.mjs',
  'tests/platform/qq-gateway-auth.test.mjs',
  'tests/platform/agent-github-question.test.mjs',
];

function run(mode, output, baseline, root = path.resolve(import.meta.dirname, '..')) {
  assert.equal(Number(process.versions.node.split('.')[0]), 22, 'CI_NODE_22_REQUIRED');
  assert(['source','tests'].includes(mode), 'CI_EXPLICIT_MODE_REQUIRED');
  assert(path.isAbsolute(output) && !fs.existsSync(output), 'CI_FRESH_ABSOLUTE_OUTPUT_REQUIRED');
  assert(path.isAbsolute(baseline), 'CI_ABSOLUTE_BASELINE_REQUIRED');
  const gitIn = (cwd, ...args) => execFileSync('git', args, { cwd, encoding:'utf8', windowsHide:true, maxBuffer:16 * 1024 ** 2 });
  const git = (...args) => gitIn(root, ...args);
  const baselineGit = (...args) => gitIn(baseline, ...args);
  const diff = (from, to) => readRawDelta(git('diff', '--raw', '--no-renames', '--no-abbrev', '-z', from, to, '--'));
  const head = git('rev-parse','HEAD').trim();
  const index = git('ls-files','--stage','-z');
  git('diff', '--quiet', 'HEAD', '--');
  git('diff', '--check', APPROVED_BASE, head);
  git('merge-base', '--is-ancestor', APPROVED_BASE, head);
  git('merge-base', '--is-ancestor', REVIEWED_PRODUCT, head);
  assert.equal(git('show', '-s', '--format=%P', REVIEWED_PRODUCT).trim(), APPROVED_BASE, 'CI_REVIEWED_PRODUCT_PARENT_CHANGED');
  const review = JSON.parse(git('show', head + ':' + SOURCE_REVIEW));
  const delta = verifyReviewDelta(review, diff(APPROVED_BASE, REVIEWED_PRODUCT), diff(APPROVED_BASE, head));
  baselineGit('diff', '--quiet', 'HEAD', '--');
  const baselineHead = baselineGit('rev-parse', 'HEAD').trim();
  assert.equal(baselineGit('rev-parse', 'HEAD^{tree}').trim(), git('rev-parse', APPROVED_BASE + '^{tree}').trim(), 'CI_HISTORICAL_TREE_CHANGED');
  if (process.env.GITHUB_ACTIONS === 'true') {
    assert.equal(baselineHead, APPROVED_BASE, 'CI_HISTORICAL_HEAD_CHANGED');
  }
  fs.mkdirSync(output, { recursive:true });
  function execute(cwd, name, args) {
    const child = spawnSync(process.execPath, args, { cwd, encoding:'utf8', windowsHide:true, timeout:600000, maxBuffer:16 * 1024 ** 2 });
    fs.writeFileSync(path.join(output, name + '.stdout.txt'), child.stdout ?? '', { flag:'wx' });
    fs.writeFileSync(path.join(output, name + '.stderr.txt'), child.stderr ?? '', { flag:'wx' });
    if (child.error || child.status !== 0) {
      process.stderr.write((child.stdout ?? '').slice(-8000) + (child.stderr ?? '').slice(-8000));
      throw new Error('CI_CHECK_FAILED:' + name, { cause:child.error });
    }
    return child.stdout;
  }

  const historicalOutput = path.join(output, 'historical');
  execute(baseline, 'historical', ['scripts/run-agent-public-ci.mjs', mode, historicalOutput]);
  const historical = JSON.parse(fs.readFileSync(path.join(historicalOutput, 'acceptance.json'), 'utf8'));
  assert.equal(historical.result, 'PUBLIC_AGENT_CI_SCOPE_VERIFIED');
  assert.equal(historical.head, baselineHead);
  let candidate;
  if (mode === 'source') {
    assert.equal(historical.evidence.nativeExit, 2, 'CI_HISTORICAL_SOURCE_SIGNAL_CHANGED');
    assert.equal(historical.evidence.sourceFiles, 798);
    candidate = delta;
  } else {
    execute(root, 'candidate-contracts', ['scripts/generate-contracts.mjs','--check']);
    const stdout = execute(root, 'candidate-tests', [
      '--import','./scripts/register-agent-public-ci-dependency.mjs',
      '--test','--test-concurrency=1', ...candidateTests,
    ]);
    candidate = validateCriticalTests({ exitCode:0, stdout });
  }
  assert.equal(git('ls-files','--stage','-z'), index, 'CI_INDEX_CHANGED');
  assert.equal(git('rev-parse','HEAD').trim(), head, 'CI_HEAD_CHANGED');
  const receipt = { result:'QQ_ARTICLE_SUCCESSOR_CI_VERIFIED', mode, head, approvedBase:APPROVED_BASE,
    historical:historical.evidence, candidate, originalGateRetained:true, productionAccessed:false, releaseAuthorized:false };
  fs.writeFileSync(path.join(output,'acceptance.json'), JSON.stringify(receipt,null,2) + '\n', { flag:'wx' });
  const summary = '### QQ article submission CI\n\n' +
    'Candidate ' + head + '\n\n' +
    (mode === 'source'
      ? 'Historical source gate retained native exit 2 with 798 sources. Reviewed candidate delta: 19 product files, 5 CI files and 1 review record.\n'
      : 'Historical critical tests: ' + historical.evidence.pass + '/' + historical.evidence.tests +
        '. Candidate tests: ' + candidate.pass + '/' + candidate.tests + ' with no skips.\n');
  process.stdout.write(summary);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { assert.equal(process.argv.length, 5, 'CI_MODE_OUTPUT_AND_BASELINE_REQUIRED'); run(...process.argv.slice(2)); }
  catch (error) { console.error(error); process.exitCode = 1; }
}
