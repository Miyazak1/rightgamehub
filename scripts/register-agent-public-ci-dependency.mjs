// Test-process bootstrap only. Use the real pinned pg package from the CI
// temporary dependency directory, or the previously verified local driver.
import fs from 'node:fs';
import path from 'node:path';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const entry = process.env.PUBLIC_AGENT_CI_PG_ENTRY;
assert(typeof entry === 'string' && path.isAbsolute(entry), 'CI_REAL_PG_ENTRY_REQUIRED');
const resolved = fs.realpathSync(entry);
assert(fs.statSync(resolved).isFile(), 'CI_REAL_PG_FILE_REQUIRED');
const url = pathToFileURL(resolved).href;
registerHooks({resolve(specifier, context, nextResolve) {
  if (specifier === 'pg') return {url, shortCircuit: true};
  return nextResolve(specifier, context);
}});
