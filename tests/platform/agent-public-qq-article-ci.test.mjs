import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { readRawDelta, SOURCE_REVIEW, verifyReviewDelta } from '../../scripts/run-agent-public-qq-article-ci.mjs';

const review = JSON.parse(fs.readFileSync(new URL('../../' + SOURCE_REVIEW, import.meta.url), 'utf8'));
const record = { path:SOURCE_REVIEW, operation:'A', previousBlob:'0'.repeat(40), blob:'1'.repeat(40) };
const full = () => [...review.productChanges, ...review.verificationChanges, record].map(change => ({...change}));

test('source review binds the complete successor delta and grants no operational authority', () => {
  assert.deepEqual(verifyReviewDelta(review, review.productChanges, full()),
    { productFiles:19, verificationFiles:5, reviewRecords:1 });
  assert.throws(() => verifyReviewDelta({...review, releaseAuthorized:true}, review.productChanges, full()), /CANNOT_AUTHORIZE_RELEASE/u);
});

test('another path, substituted content and missing paths cannot satisfy the review', () => {
  const renamed = full(); renamed[0].path = 'apps/api/src/unreviewed.mjs';
  const changed = full(); changed[0].blob = 'e'.repeat(40);
  const omitted = full().slice(1);
  const recordRemoved = full(); recordRemoved[recordRemoved.length-1].path = 'docs/unreviewed.md';
  for (const candidate of [renamed,changed,omitted,recordRemoved]) {
    assert.throws(() => verifyReviewDelta(review,review.productChanges,candidate), /SOURCE_REVIEW_/u);
  }
});

test('a historical source change and a duplicate candidate path cannot hide behind the manifest', () => {
  const extra = full();
  extra[0].path = 'scripts/verify-agent-main-nonpaper-candidate.mjs';
  assert.throws(() => verifyReviewDelta(review,review.productChanges,extra), /UNBOUND_CHANGE/u);
  const blob = 'a'.repeat(40), previous = '0'.repeat(40);
  const line = ':000000 100644 ' + previous + ' ' + blob + ' A\0one.mjs\0';
  const symlink = line.replace(' 100644 ', ' 120000 ');
  assert.throws(() => readRawDelta(line + line), /DUPLICATE_PATH/u);
  assert.throws(() => readRawDelta(symlink), /UNSUPPORTED_ENTRY/u);
  assert.deepEqual(readRawDelta(line), [{path:'one.mjs',operation:'A',previousBlob:previous,blob}]);
});
