import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SOURCE_REVIEW, verifyCapabilityDelta, verifyFixtureConnections } from '../../scripts/run-agent-public-qq-capability-ci.mjs';

const record = JSON.parse(readFileSync(new URL('../../' + SOURCE_REVIEW, import.meta.url), 'utf8'));
const delta = [...record.productChanges, ...record.verificationChanges,
  { path: SOURCE_REVIEW, operation: 'A', previousBlob: '0'.repeat(40), blob: 'a'.repeat(40) }];

test('successor source review rejects stale ancestors, modified bytes and unexpected paths', () => {
  assert.deepEqual(verifyCapabilityDelta(record, record.productChanges, delta),
    { productFiles: 38, verificationFiles: 3, reviewRecords: 1 });
  assert.throws(() => verifyCapabilityDelta({ ...record, predecessor: record.reviewedProduct }, record.productChanges, delta),
    /QQ_REVIEW_PREDECESSOR_CHANGED/);
  const replaced = patch => [{ ...delta[0], ...patch }, ...delta.slice(1)];
  assert.throws(() => verifyCapabilityDelta(record, record.productChanges, replaced({ blob: 'e'.repeat(40) })), /QQ_REVIEW_UNBOUND_CHANGE/);
  assert.throws(() => verifyCapabilityDelta(record, record.productChanges, replaced({ path: 'unexpected.mjs' })), /QQ_REVIEW_UNBOUND_CHANGE/);
  assert.throws(() => verifyCapabilityDelta(record, record.productChanges, delta.slice(1)), /QQ_REVIEW_UNREVIEWED_PATH_COUNT/);
  assert.throws(() => verifyCapabilityDelta({ ...record, releaseAuthorized: true }, record.productChanges, delta), /QQ_REVIEW_CANNOT_AUTHORIZE_RELEASE/);
});

test('CI requires isolated PostgreSQL for both article revisions and the permissions test role', () => {
  const env = {
    QQ_ARTICLE_TEST_DATABASE_URL:'postgresql://postgres@127.0.0.1:15432/qq_article_test',
    QQ_ARTICLE_PREDECESSOR_DATABASE_URL:'postgresql://postgres@127.0.0.1:15433/qq_article_test',
    QA_LEDGER_TEST_URL:'postgresql://qa_ledger_test@127.0.0.1:15432/qa_ledger_test_' + 'a'.repeat(32),
    QA_LEDGER_TEST_ISOLATED:'1',
  };
  verifyFixtureConnections(env);
  assert.throws(() => verifyFixtureConnections({ ...env, QQ_ARTICLE_PREDECESSOR_DATABASE_URL:env.QQ_ARTICLE_TEST_DATABASE_URL }),
    /QQ_CI_ARTICLE_DATABASES_MUST_BE_ISOLATED/);
  assert.throws(() => verifyFixtureConnections({ ...env, QA_LEDGER_TEST_URL:env.QA_LEDGER_TEST_URL.replace('127.0.0.1', 'elsewhere.invalid') }),
    /QQ_CI_EXTERNAL_DATABASE_DENIED/);
});
