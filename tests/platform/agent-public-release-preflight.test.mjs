import test from 'node:test';import assert from 'node:assert/strict';
import {captureReleaseDataState} from '../../scripts/agent-public-release-data-state.mjs';
import {inspectPublicReleasePreflight} from '../../scripts/agent-public-release-preflight.mjs';
test('invalid capture roles, drivers and unbounded row limits fail before connecting',async()=>{
 let connections=0;const pool={connect(){connections++;throw Error('DATABASE_MUST_NOT_CONNECT');}},base={pool,Query:class{},role:'api',database:'fixture_api',user:'fixture_user'};
 for(const change of [{role:'other'},{Query:null},{pool:null},{maximumRows:0},{maximumRows:10000001},{maximumRows:1.2},{maximumRowBytes:0},{maximumRowBytes:64*1024**2+1},{maximumRowBytes:Infinity},{database:null},{user:2}])await assert.rejects(captureReleaseDataState({...base,...change}),/DATA_SCOPE_REQUIRED/);
 assert.equal(connections,0);
});
test('publication requires distinct database pools and a bounded maintenance horizon',async()=>{
 let connections=0;const connect=()=>{connections++;throw Error('DATABASE_MUST_NOT_CONNECT');},api={pool:{connect},database:'api',user:'fixture'},qq={pool:{connect},database:'qq',user:'fixture'},base={api,qq,Query:class{},root:'/fixture'};
 for(const change of [{qq:{...qq,pool:api.pool}},{qq:{...qq,database:'api'}},{root:0},{lookAheadSeconds:59},{lookAheadSeconds:3601},{lookAheadSeconds:NaN},{lookAheadSeconds:61.5},{api:null},{qq:null}])await assert.rejects(inspectPublicReleasePreflight({...base,...change}),/PREFLIGHT_SCOPE_REQUIRED/);
 assert.equal(connections,0);
});
