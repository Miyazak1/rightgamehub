import test from 'node:test';import assert from 'node:assert/strict';
import {reserveManualReceiveRecovery,manualReceiveRecoverySequence} from '../../scripts/agent-public-manual-receive-recovery.mjs';
const now=Date.UTC(2026,11,8),prior={version:1,attempts:[],incident:null,stableSince:null,manualRequired:false,lastAt:now-1};
test('manual reservation retains the full history and nested evidence, and uses the unchanged shared policy validation',()=>{
 const state={...prior,attempts:[now-3*86400000],evidence:{immutable:['earlier']}},snapshot=structuredClone(state),r=reserveManualReceiveRecovery(state,now);r.evidence.immutable.push('new');assert.deepEqual(state,snapshot);assert.deepEqual(r.attempts,[...state.attempts,now]);
 for(const invalid of [null,{...prior,version:2},{...prior,attempts:null},{...prior,attempts:[now+1]},{...prior,attempts:[1.5]},{...prior,manualRequired:'false'}])assert.throws(()=>reserveManualReceiveRecovery(invalid,now));
 // Two attempts in the rolling day block; a third, old attempt is retained.
 assert.throws(()=>reserveManualReceiveRecovery({...prior,attempts:[now-3*86400000,now-3600000,now-1800000]},now),/DAILY_RESTART_LIMIT/);
 assert.throws(()=>reserveManualReceiveRecovery({...prior,attempts:[now-899999]},now),/RESTART_COOLDOWN/);assert.equal(reserveManualReceiveRecovery({...prior,attempts:[now-900000]},now).attempts.length,2);
});
test('failed initial guard or durable reservation cannot issue a stop or start',async()=>{
 for(const failure of ['guard','save']){const calls=[],io=Object.fromEntries(['guard','save','backup','confirmIncident','assertIdle','stop','guardStopped','start','verify'].map(key=>[key,async()=>{calls.push(key);if(key===failure)throw Error('INJECTED_'+key);} ]));await assert.rejects(manualReceiveRecoverySequence({reserved:reserveManualReceiveRecovery(prior,now),io}),/INJECTED/);assert(!calls.includes('stop'));assert(!calls.includes('start'));assert.deepEqual(calls,failure==='guard'?['guard']:['guard','save']);}
});
