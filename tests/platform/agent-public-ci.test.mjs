import test from 'node:test';
import assert from 'node:assert/strict';
import {validateCriticalTests, validateSourceBoundary} from '../../scripts/run-agent-public-ci.mjs';

const expected = {head: 'a'.repeat(40), main: 'b'.repeat(40), source: 'c'.repeat(40)};
const sourceReceipt = () => ({
  result: 'STRICT_NONPAPER_BOUNDARY_VERIFIED_INTEGRATION_BLOCKED',
  candidateHead: expected.head, main: expected.main, source: expected.source,
  sourceFilesVerified: 798, originalMigrationFilesUnchanged: 69, excludedMigrationFiles: 11,
  unexpectedChangedFiles: 0, migrationGuardRetained: true,
  migrationFailure: 'migration sequence gap at 0154_agent_capability_execution_fabric.sql',
  readyToMerge: false, readyToDeploy: false, onlineTouched: false,
  servicesRestarted: false, modelsInvoked: false, oldTasksRetried: false,
});
const tap = (changes = {}) => Object.entries({tests: 4, pass: 4, fail: 0, cancelled: 0, skipped: 0, ...changes})
  .map(([key, value]) => '# ' + key + ' ' + value).join('\n');

test('source-only CI retains exit 2 and grants no integration acceptance', () => {
  assert.deepEqual(validateSourceBoundary({exitCode: 2, receipt: sourceReceipt(), expected}),
    {nativeExit: 2, sourceFiles: 798, sourceOnly: true, integrationAcceptanceGranted: false});
});

test('a zero or failing command cannot impersonate the expected source-only outcome', () => {
  for (const exitCode of [0, 1, null]) assert.throws(() => validateSourceBoundary({exitCode, receipt: sourceReceipt(), expected}));
  assert.throws(() => validateSourceBoundary({exitCode: 2, receipt: {}, expected}));
});

test('exit 2 cannot hide a different candidate, smaller scope or unreviewed files', () => {
  for (const changes of [{candidateHead: 'd'.repeat(40)}, {main: 'd'.repeat(40)}, {source: 'd'.repeat(40)},
    {sourceFilesVerified: 797}, {originalMigrationFilesUnchanged: 68}, {excludedMigrationFiles: 10},
    {unexpectedChangedFiles: 1}, {migrationGuardRetained: false}, {migrationFailure: 'different failure'}]) {
    assert.throws(() => validateSourceBoundary({exitCode: 2, receipt: {...sourceReceipt(), ...changes}, expected}));
  }
});

test('source evidence cannot claim release authority or side effects', () => {
  for (const key of ['readyToMerge', 'readyToDeploy', 'onlineTouched', 'servicesRestarted', 'modelsInvoked', 'oldTasksRetried']) {
    assert.throws(() => validateSourceBoundary({exitCode: 2, receipt: {...sourceReceipt(), [key]: true}, expected}));
  }
});

test('only a successful, nonempty suite with every case passed qualifies', () => {
  assert.equal(validateCriticalTests({exitCode: 0, stdout: tap()}).pass, 4);
  for (const changes of [{tests: 0, pass: 0}, {pass: 3, fail: 1}, {pass: 3, skipped: 1}, {pass: 3, cancelled: 1}]) {
    assert.throws(() => validateCriticalTests({exitCode: 0, stdout: tap(changes)}));
  }
  assert.throws(() => validateCriticalTests({exitCode: 1, stdout: tap()}));
  assert.throws(() => validateCriticalTests({exitCode: 0, stdout: 'command completed'}));
});
