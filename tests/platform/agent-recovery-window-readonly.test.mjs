import test from 'node:test';import assert from 'node:assert/strict';
import {collectWindowDiagnostic,outboxBlockerSQL,diagnosticShell} from '../../scripts/agent-recovery-window-readonly.mjs';
import {ENTRY_OUTBOX_SQL} from '../../scripts/agent-production-entry-window.mjs';
const io=()=>({queries:[['api','agent_runs','x'],['api','agent_runtime_outbox','x'],['qq','mooyu_qq.messages','x']],exists:()=>true,count:()=>0,outbox:()=>({blocking:0,total:178,retained:178}),details:()=>[],upcoming:()=>0});
test('diagnostic collects all blocking ledgers without changing the gate or dispatching',async()=>{
 const input=io(),emitted=[];input.count=role=>role==='qq'?1:2;input.outbox=()=>({blocking:3,total:181,retained:178});
 input.details=()=>[{count:1,state:'running',input_text:'private8137'}];
 const r=await collectWindowDiagnostic(input,r=>emitted.push(r));
 assert.equal(r.blocking.length,3);assert.equal(r.drillApproved,false);assert.equal(r.tasksRetried,false);assert.equal(r.faultInjected,false);
 assert(!JSON.stringify(emitted).includes('private8137'));assert(!JSON.stringify(emitted).includes('input_text'));assert.equal(emitted.filter(x=>x.section==='windowCount').length,3);
});
test('read failures and missing ledgers remain visible and never imply clear window',async()=>{
 const input=io();input.exists=(_r,t)=>t!=='agent_runs';input.outbox=()=>{throw Error('private value not for output');};
 const r=await collectWindowDiagnostic(input);assert.equal(r.errors.length,2);assert(!JSON.stringify(r).includes('private value'));assert.equal(r.drillApproved,false);
});
test('no blockers is observation only; malformed counts fail closed',async()=>{
 const input=io(),r=await collectWindowDiagnostic(input);assert.equal(r.result,'QQ_DRILL_WINDOW_NO_BLOCKERS_OBSERVED');assert.equal(r.gateUnchanged,true);assert.equal(r.drillApproved,false);
 input.count=()=>-1;assert.equal((await collectWindowDiagnostic(input)).errors.length,2);
});
test('outbox diagnostic uses the pinned exact predicate rather than widening retained work',()=>{
 const result=outboxBlockerSQL(ENTRY_OUTBOX_SQL);
 assert(result.includes("r.workflow_version IN(1,2,3,4)"));assert(result.includes('WHERE NOT q.retained'));
 assert(result.includes('s.attempt_started_at IS NULL'));assert(!result.includes('IN(1,2,3,4,5)'));
 assert.throws(()=>outboxBlockerSQL('SELECT 1'));
 const shell=diagnosticShell();assert(!shell.includes('disconnect-once'));assert(!shell.includes('ss -K'));assert(shell.includes('ctx.assertPreserved()'));
});
