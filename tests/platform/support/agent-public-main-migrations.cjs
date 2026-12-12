// The immutable main-0069 lineage is a legacy test fixture, not today's
// default migration entry. Never omit files from the actual legacy loader.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');
const manifestSha256 = '88d1ba63a893a7349de648938ed054638c13028adcb2c280a5939f3cde2af1f3';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
function readLegacyMainMigrationSet() {
  const raw = fs.readFileSync(path.join(root, 'apps/api/common-schema/manifest.json'), 'utf8').replace(/\r\n?/g, '\n');
  assert.equal(sha(raw), manifestSha256, 'The independently pinned public manifest changed.');
  const manifest = JSON.parse(raw);
  assert.equal(manifest.baseMigrations.length, 69);
  return manifest.baseMigrations.map((record, i) => {
    assert.equal(record.version, String(i + 1).padStart(4, '0'));
    assert.match(record.path, /^apps\/api\/migrations\/\d{4}_[a-z0-9_]+\.sql$/);
    const file = path.resolve(root, record.path);
    assert.equal(fs.realpathSync(file), file);
    assert(fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink());
    const sql = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
    assert.equal(sha(sql), record.checksum_sha256, record.path);
    return { name: path.basename(file), sql, version: record.version, checksum: record.checksum_sha256 };
  });
}

async function withLegacyMainMigrationFixture(action) {
  const records = readLegacyMainMigrationSet();
  const parent = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(parent, 'public-main69-'));
  try {
    for (const record of records) fs.writeFileSync(path.join(directory, record.name), record.sql, { flag: 'wx', mode: 0o600 });
    return await action(directory);
  } finally {
    // Only the fresh directory created above is removed; no source or retained
    // database/backup/lock path can be selected by this helper.
    assert.equal(fs.realpathSync(directory), path.resolve(directory));
    assert.equal(path.dirname(directory), parent);
    assert(path.basename(directory).startsWith('public-main69-'));
    fs.rmSync(directory, { recursive: true });
  }
}

module.exports = { readLegacyMainMigrationSet, withLegacyMainMigrationFixture };
