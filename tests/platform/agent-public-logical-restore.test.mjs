import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import crypto from 'node:crypto';
import {dumpFingerprint,compareDumps,verifyExistingApiRestore} from '../../scripts/agent-public-logical-restore.mjs';

const removeOwnFixture=dir=>{const base=fs.realpathSync(os.tmpdir()),resolved=fs.realpathSync(dir),relative=path.relative(base,resolved);if(!relative||relative.startsWith('..')||path.isAbsolute(relative))throw Error('OWNED_TEMP_FIXTURE_REQUIRED');fs.rmSync(resolved,{recursive:true,force:true});};

test('restore accepts only explicitly enabled CHECK equivalence and rejects other schema/data changes',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'restore-normalized-'));
 const sql=expr=>`CREATE TABLE public.t (a integer DEFAULT 1,b integer,CONSTRAINT c CHECK (${expr}));\nCOPY public.t (a,b) FROM stdin;\n2\t3\n\\.\nGRANT SELECT ON public.t TO reader;\n`;
 const fp=async(n,s)=>{const f=path.join(dir,n);fs.writeFileSync(f,s);return dumpFingerprint(f,{normalizeChecks:true});};
 try {
  const before=await fp('original.sql',sql('(a>0 AND a<5) AND b>0')),after=await fp('after.sql',sql('a>0 AND a<5 AND b>0'));
  assert.equal(compareDumps(before,after),false);assert.equal(compareDumps(before,after,{allowCheckNormalization:true}),true);
  for(const s of [sql('a>=0 AND a<5 AND b>0'),sql('a>0 OR a<5 AND b>0'),sql('a>0 AND a<5 AND b>0').replace('DEFAULT 1','DEFAULT 2'),sql('a>0 AND a<5 AND b>0').replace('2\t3','2\t4'),sql('a>0 AND a<5 AND b>0').replace('GRANT SELECT','GRANT ALL')])assert.equal(compareDumps(before,await fp('changed.sql',s),{allowCheckNormalization:true}),false);
  assert.equal(compareDumps(before,{...after,checkNormalization:{...after.checkNormalization,version:'unknown'}},{allowCheckNormalization:true}),false);
 }finally{removeOwnFixture(dir);}
});
test('prior evidence reuse verifies pinned backup and saved fingerprints without changing old files',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'restore-prior-evidence-'));
 const a='CREATE TABLE public.t(a integer,b integer,CONSTRAINT c CHECK (((a>0 AND a<5) AND b>0)));\n',b='CREATE TABLE public.t(a integer,b integer,CONSTRAINT c CHECK ((a>0 AND a<5 AND b>0)));\n';
 try {
  fs.writeFileSync(path.join(dir,'api.dump'),'synthetic backup fixture');fs.writeFileSync(path.join(dir,'api-restored.dump'),'synthetic restored fixture');
  fs.writeFileSync(path.join(dir,'api-original.private.sql'),a);fs.writeFileSync(path.join(dir,'api-restored.private.sql'),b);
  const hash=s=>crypto.createHash('sha256').update(s).digest('hex'),backup={sha256:hash('synthetic backup fixture'),bytes:Buffer.byteLength('synthetic backup fixture')};
  fs.writeFileSync(path.join(dir,'api-backup.json'),JSON.stringify(backup));
  fs.writeFileSync(path.join(dir,'api-comparison.private.json'),JSON.stringify({original:await dumpFingerprint(path.join(dir,'api-original.private.sql')),restored:await dumpFingerprint(path.join(dir,'api-restored.private.sql')),matched:false}));
  const before=new Map(fs.readdirSync(dir).map(f=>[f,hash(fs.readFileSync(path.join(dir,f)))])),result=await verifyExistingApiRestore(dir);
  assert.equal(result.priorEvidenceReused,true);assert.equal(result.originalTargetRestarted,false);assert.equal(result.normalizedSchemaMatched,true);
  for(const [f,digest]of before)assert.equal(hash(fs.readFileSync(path.join(dir,f))),digest);
  fs.appendFileSync(path.join(dir,'api-restored.private.sql'),'-- altered\n');await assert.rejects(verifyExistingApiRestore(dir),/PRIOR_RESTORE_EVIDENCE_CHANGED/);
  fs.writeFileSync(path.join(dir,'api-restored.private.sql'),b);fs.appendFileSync(path.join(dir,'api.dump'),'changed');await assert.rejects(verifyExistingApiRestore(dir),/PRIOR_API_BACKUP_CHANGED/);
 }finally{removeOwnFixture(dir);}
});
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
  }finally { removeOwnFixture(dir); }
});
