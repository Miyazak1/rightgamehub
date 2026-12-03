import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {dumpFingerprint} from '../../scripts/agent-database-restore-drill.mjs';
import {compareStoredFingerprints,schemaBlocks,compareSchemaBlocks,inspectRestoreEvidence,mismatchDiagnosticShell} from '../../scripts/agent-restore-mismatch-readonly.mjs';
test('diagnosis distinguishes rows, sequences, strict schema and block order without exposing contents',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'restore-mismatch-readonly-'));
 const one="-- Name: a; Type: TABLE; Schema: public; Owner: owner\nCREATE TABLE public.a(id integer);\n";
 const two="-- Name: b; Type: TABLE; Schema: public; Owner: owner\nCREATE TABLE public.b(id integer);\n";
 const data="-- Name: a; Type: TABLE DATA; Schema: public; Owner: owner\nCOPY public.a (id) FROM stdin;\nprivate8137\n\\.\nSELECT pg_catalog.setval('a_seq',9,true);\n";
 const write=(n,s)=>{const f=path.join(dir,n);fs.writeFileSync(f,s);return f;};
 try {
  const a=write('api-original.private.sql',one+two+data),b=write('api-restored.private.sql',two+one+data);
  const x=await dumpFingerprint(a),y=await dumpFingerprint(b),content=compareStoredFingerprints(x,y),blocks=compareSchemaBlocks(await schemaBlocks(a),await schemaBlocks(b));
  assert(content.tableDataEqual&&content.sequencesEqual);assert.equal(content.strictSchemaEqual,false);assert.equal(blocks.exactBlockMultisetEqual,true);assert.equal(blocks.orderedBlockDigestsEqual,false);
  assert(!JSON.stringify(blocks).includes('private8137'));
  fs.writeFileSync(path.join(dir,'api-comparison.private.json'),JSON.stringify({original:x,restored:y,matched:false}));
  fs.writeFileSync(path.join(dir,'stopped.json'),JSON.stringify({result:'DATABASE_RESTORE_DRILL_STOPPED',code:'FULL_RESTORE_CONTENT_MISMATCH',completedDatabases:0}));
  const result=await inspectRestoreEvidence(dir);assert.equal(result.restoreAccepted,false);assert.equal(result.targetsStarted,false);assert(!JSON.stringify(result).includes('private8137'));
  const changed=write('changed.sql',one.replace('integer','text')+two+data.replace('private8137','changed8356'));
  assert.equal(compareStoredFingerprints(x,await dumpFingerprint(changed)).tableDataEqual,false);
  assert.equal(compareSchemaBlocks(await schemaBlocks(a),await schemaBlocks(changed)).exactBlockMultisetEqual,false);
  assert.equal(compareStoredFingerprints(x,await dumpFingerprint(write('seq.sql',(one+two+data).replace('9,true','8,true')))).sequencesEqual,false);
  await assert.rejects(schemaBlocks(write('truncated.sql',data.split('\\.')[0])),/TRUNCATED_COPY_DATA/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('generated readonly diagnosis has valid Node syntax and no execution-mode command',()=>{
 const shell=mismatchDiagnosticShell(),body=shell.split("<<'RESTORE_MISMATCH_READONLY'\n")[1].split('\nRESTORE_MISMATCH_READONLY')[0];
 assert.equal(spawnSync(process.execPath,['--input-type=module','--check'],{input:body,encoding:'utf8'}).status,0);
 assert(!shell.includes('database-restore-isolated'));assert(!shell.includes("docker(['start'"));assert(shell.includes('ctx.assertPreserved()'));
});
