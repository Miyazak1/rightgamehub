const test = require('node:test'), assert = require('node:assert/strict');
const { assertLocalCopy } = require('../helpers/docker-copy-contract.cjs');
test('COPY contracts recognize parent directories, JSON and multi-source syntax in the requested stage', () => {
  const text = 'FROM node AS build\nCOPY packages ./packages\nCOPY a.mjs b.mjs ./scripts/\nCOPY ["theme.css", "./theme.css"]\n';
  for (const [a,b] of [['packages/tool/src/a.mjs','packages/tool/src/a.mjs'],['b.mjs','scripts/b.mjs'],['theme.css','theme.css']]) assertLocalCopy(text,a,b,{stage:'build'});
});
test('COPY contracts reject comments, a sibling prefix, wrong destinations, stages and cross-stage copies', () => {
  for (const text of ['FROM node AS build\n# COPY packages ./packages','FROM node AS build\nCOPY packages-other ./packages','FROM node AS build\nCOPY packages ./other','FROM node AS unused\nCOPY packages ./packages','FROM node AS build\nCOPY --from=other packages ./packages']) {
    assert.throws(() => assertLocalCopy(text,'packages/tool/a.mjs','packages/tool/a.mjs',{stage:'build'}), /No local COPY/);
  }
});
