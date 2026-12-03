import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {dumpFingerprint,compareDumps} from '../../scripts/agent-database-restore-drill.mjs';
import {socketTuple,killFilter,observeReconnect} from '../../scripts/agent-qq-transport-drill.mjs';

test('full dump comparison preserves duplicate rows, data, sequence state, ACL and DDL',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'recovery-proof-'));
  const sql="-- PostgreSQL database dump\n\\restrict abc123\nCREATE TABLE public.t (id integer);\nCOPY public.t (id) FROM stdin;\n1\n2\n1\n\\.\nSELECT pg_catalog.setval('public.t_id_seq', 9, true);\nGRANT SELECT ON public.t TO reader;\n\\unrestrict abc123\n";
  const fp=async(name,text)=>{const f=path.join(dir,name);fs.writeFileSync(f,text);return dumpFingerprint(f);};
  try {
    const a=await fp('a.sql',sql),b=await fp('b.sql',sql.replace('1\n2\n1','2\n1\n1').replaceAll('abc123','z987'));
    assert.equal(compareDumps(a,b),true);
    for(const changed of [sql.replace('1\n2\n1','1\n2'),sql.replace('2\n1','3\n1'),sql.replace('9, true','8, true'),sql.replace('SELECT ON','ALL ON'),sql.replace('integer','text')])
      assert.equal(compareDumps(a,await fp('changed.sql',changed)),false);
    await assert.rejects(fp('bad.sql',sql.split('\\.')[0]),/TRUNCATED_COPY_DATA/);
  }finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test('socket reset selector requires one exact peer and both port numbers',()=>{
  const endpoints={localIP:'172.19.0.3',peerIP:'172.19.0.2'};
  const t=socketTuple('0 0 172.19.0.3:6700 172.19.0.2:38543',endpoints);
  assert.deepEqual(killFilter(t),['-4','-K','state','established','src','172.19.0.3','sport','=',':6700','dst','172.19.0.2','dport','=',':38543']);
  for(const raw of ['', '0 0 172.19.0.3:6700 172.19.0.5:38543','0 0 172.19.0.3:6780 172.19.0.2:38543','0 0 [::1]:6700 [::1]:38543','0 0 172.19.0.3:6700 172.19.0.2:38543\n0 0 172.19.0.3:6700 172.19.0.2:38544'])
    assert.throws(()=>socketTuple(raw,endpoints));
  assert.throws(()=>killFilter({...t,peerIP:'0.0.0.0;true'}));
});
test('reconnect requires a new tuple and three new healthy snapshots, timeout never retries a fault',async()=>{
  let now=100000,reads=0;
  const initial={localIP:'172.19.0.3',localPort:6700,peerIP:'172.19.0.2',peerPort:38543};
  const readSample=()=>({binding:{botId:'3922489710'},groupId:'905757031',paperEnabled:false,
    runtime:{snapshotVersion:2,available:true,loggedIn:true,coreReady:true,accountMatches:true,groupReady:true,connected:true,observation:'fresh',restartRequired:false,verifiedAt:new Date(now).toISOString()}});
  const r=await observeReconnect({initial,faultAt:now,now:()=>now,sleep:async()=>{now+=1000;},readTuple:()=>({...initial,peerPort:++reads>2?38544:38543}),readSample});
  assert.equal(r.freshHealthySnapshots,3);assert.ok(r.reconnectedMilliseconds>=2000);
  const faultAt=now;
  await assert.rejects(observeReconnect({initial,faultAt,now:()=>now,sleep:async()=>{now+=1000;},timeout:4000,readTuple:()=>initial,readSample}),/AUTOMATIC_RECONNECT_NOT_PROVEN_NO_RETRY/);
});
