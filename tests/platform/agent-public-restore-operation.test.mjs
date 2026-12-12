import test from 'node:test';import assert from 'node:assert/strict';
import {restoreOne} from '../../scripts/agent-public-logical-restore.mjs';
const base={source:{user:'fixture',database:'fixture',container:'fixture'},directory:'unused',label:'api'};
test('invalid restore scope, deadlines and notification hooks fail before source or Docker access',async()=>{
 let probes=0;const inspectSource=()=>{probes++;throw Error('SOURCE_PROBE_STOP');};
 for(const value of [null,'600000',0,999,1800001,Infinity,600000.5])await assert.rejects(restoreOne({...base,inspectSource,operationTimeoutMilliseconds:value}),/RESTORE_OPERATION_OPTIONS_INVALID/);
 for(const value of [null,0,false,{},[]])await assert.rejects(restoreOne({...base,inspectSource,onTargetCreated:value}),/RESTORE_OPERATION_OPTIONS_INVALID/);
 for(const label of [undefined,'desktop','../escape','api/other'])await assert.rejects(restoreOne({...base,inspectSource,label}),/RESTORE_OPERATION_OPTIONS_INVALID/);
 assert.equal(probes,0);
});
test('explicit bounded local deadlines retain the original source identity guard',async()=>{
 let probes=0;for(const value of [1000,600000,1800000])await assert.rejects(restoreOne({...base,operationTimeoutMilliseconds:value,onTargetCreated:()=>{throw Error('MUST_NOT_REACH_TARGET');},inspectSource:()=>{probes++;throw Error('SOURCE_PROBE_STOP');}}),/SOURCE_PROBE_STOP/);assert.equal(probes,3);
});
