import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import{buildFollowupCode,wrapFollowup}from'../../scripts/build-agent-production-baseline-followup.mjs';
const migrations=Array.from({length:167},(_,i)=>[String(i+1).padStart(4,'0'),'a'.repeat(64)]);
test('supplement binds migration checks to a complete catalog and keeps the outbox proof read-only',()=>{
 const code=buildFollowupCode(migrations);new vm.Script(code);assert(code.includes('default_transaction_read_only=on'));assert(code.includes('outboxWindow'));assert(code.includes('matchesRelease166'));assert(code.includes("'/app/apps/qq-channel/package.json'"));
 assert.throws(()=>buildFollowupCode(migrations.slice(0,166)));for(const forbidden of["run(['restart'","run(['stop'","run(['start'","migrate-cli.mjs"])assert(!code.includes(forbidden));
});
test('supplement retains the existing runtime selection without fetching or writing server files',()=>{
 const text=wrapFollowup('console.log("read-only");\n','(\nset -eu\nruntime="existing"\nnice -n 10 "$runtime" <<OLD\nOLD\n)\n');assert(text.startsWith('(\nset -eu\nruntime="existing"\n'));assert(text.includes('AGENT_BASELINE_FOLLOWUP_NODE'));assert(!text.includes('curl'));assert.throws(()=>wrapFollowup('', 'no runtime header'));
});
