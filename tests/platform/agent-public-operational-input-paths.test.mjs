import fs from 'node:fs';import test from 'node:test';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {collectOperationalInputPaths} from '../../scripts/agent-public-operational-input-paths.mjs';
const fixture=JSON.parse(fs.readFileSync(new URL('./fixtures/operational-input-paths.json',import.meta.url))),sha=s=>createHash('sha256').update(s).digest('hex');
// These portable cases use frozen Babel ASTs; the actual audit command also
// reparses all twelve source strings with the pinned parser before scanning.
function scan(name){const row=fixture.cases.find(r=>r.name===name);assert(row);assert.equal(sha(row.source),row.sourceSha256);const before=JSON.stringify(row.ast),out=collectOperationalInputPaths(row.ast,{file:'scripts/fixture.mjs',heldPaths:fixture.held});assert.equal(JSON.stringify(row.ast),before);assert.equal(out.sourceEvaluated,false);return out;}
const paths=rows=>[...new Set(rows.map(r=>r.to))].sort();
test('file hash helpers retain missing script input references',()=>{assert.deepEqual(paths(scan('hash-reader').inputs),['scripts/held-updater.mjs']);});
test('literal filename loops expose every copied input and keep destinations separate',()=>{const r=scan('copy-loop');assert.deepEqual(paths(r.inputs),['scripts/held-core.mjs','scripts/public-reader.mjs']);assert.deepEqual(paths(r.outputs),['scripts/held-core.mjs','scripts/public-reader.mjs']);assert.equal(r.unresolvedLoops.length,0);});
test('a throwing canary written to a known output is not an imported source',()=>{const r=scan('write-canary');assert.equal(r.inputs.length,0);assert.deepEqual(paths(r.outputs),['scripts/held-core.mjs']);});
test('copy source and destination have distinct AST argument roles',()=>{const r=scan('copy-input-output');assert.deepEqual(paths(r.inputs),['scripts/held-core.mjs']);assert.deepEqual(paths(r.outputs),['scripts/held-updater.mjs']);});
test('multiline write destinations remain outputs at the nested path expression',()=>{const r=scan('multiline-output');assert.equal(r.inputs.length,0);assert(r.outputs.some(r=>r.line===2&&r.to==='scripts/held-core.mjs'));});
test('hash wrappers are conservatively retained for review rather than silently ignored',()=>{assert.deepEqual(paths(scan('unknown-helper').inputs),fixture.held.slice().sort());});
test('unknown runtime loop values stay unresolved and never become fabricated paths',()=>{const r=scan('dynamic-loop');assert.equal(r.inputs.length,0);assert.equal(r.unresolvedLoops.length,1);});
test('static template paths inside literal loops retain script dependencies',()=>{assert.deepEqual(paths(scan('templates').inputs),['scripts/held-updater.mjs']);});
test('text containing a reader call is never parsed or executed as source',()=>{const r=scan('no-string-evaluation');assert.equal(r.inputs.length,0);assert.equal(r.outputs.length,0);});
test('function parameters shadow outer literal loop bindings',()=>{assert.equal(scan('parameter-shadow').inputs.length,0);});
test('an input is retained even when the same file is also an output',()=>{const r=scan('literal-read-and-output');assert.deepEqual(paths(r.inputs),['scripts/held-core.mjs']);assert.deepEqual(paths(r.outputs),['scripts/held-core.mjs']);});
test('non-script and escaping path expressions do not masquerade as script roots',()=>{assert.equal(scan('escape-not-script').inputs.length,0);});
