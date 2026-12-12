const assert = require('node:assert/strict');
const path = require('node:path').posix;
const clean = value => path.normalize(value.replace(/^\.\//, '')).replace(/\/$/, '');

// Check the actual local COPY projection, including a parent directory or a
// multi-source instruction. Comments and copies from another stage do not count.
function assertLocalCopy(dockerfile, source, destination, { stage } = {}) {
  assert.ok(stage, 'An explicit build stage is required');
  let currentStage;
  for (const line of dockerfile.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const from = line.match(/^\s*FROM\s+\S+(?:\s+AS\s+(\S+))?\s*$/i);
    if (from) { currentStage = from[1]; continue; }
    const copy = line.match(/^\s*COPY\s+(.+?)\s*$/i);
    if (!copy || currentStage !== stage) continue;
    let args = copy[1], remote = false;
    while (args.startsWith('--')) {
      const flag = args.match(/^--(from|chown|chmod)=\S+\s+/);
      assert.ok(flag, 'Unsupported COPY flag in contract fixture: ' + args);
      if (flag[1] === 'from') remote = true;
      args = args.slice(flag[0].length);
    }
    if (remote) continue;
    const tokens = args.startsWith('[') ? JSON.parse(args) : args.split(/\s+/);
    assert.ok(tokens.length >= 2 && tokens.every(x => typeof x === 'string'));
    const target = tokens.at(-1), inputs = tokens.slice(0, -1);
    for (const input of inputs) {
      if (/[*?$]/.test(input + target)) continue;
      const local = clean(input), wanted = clean(source);
      if (wanted !== local && !wanted.startsWith(local + '/')) continue;
      const suffix = wanted.slice(local.length).replace(/^\//, '');
      const projected = suffix ? path.join(target, suffix)
        : (target.endsWith('/') || inputs.length > 1 ? path.join(target, path.basename(local)) : target);
      if (clean(projected) === clean(destination)) return;
    }
  }
  assert.fail(`No local COPY in ${stage} maps ${source} to ${destination}`);
}
module.exports = { assertLocalCopy };
