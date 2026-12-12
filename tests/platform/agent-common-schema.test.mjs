import test from 'node:test';import assert from 'node:assert/strict';
import {parseCommonSql} from '../../apps/api/src/agent-common-schema.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {applyCommonSchema} from '../../apps/api/src/agent-common-schema.mjs';
test('unit wrapper stripping respects quoted semicolons, nested procedural blocks and comments',()=>{
 const sql="BEGIN; -- prefix\nCREATE FUNCTION sample() RETURNS void LANGUAGE plpgsql AS $$BEGIN PERFORM 'COMMIT;'; END;$$; CREATE TABLE sample_table(id int); COMMIT; -- tail";
 const parsed=parseCommonSql(sql);assert.deepEqual(parsed.tables,['sample_table']);assert.deepEqual(parsed.functions,['sample']);assert.match(parsed.body,/CREATE FUNCTION/);assert.match(parsed.body,/'COMMIT;'/);assert(!parsed.body.trim().endsWith('COMMIT;'));
});
test('top-level transaction control and non-SQL meta commands cannot detach a receipt from its SQL',()=>{
 for(const sql of ['CREATE TABLE x(id int);','BEGIN;CREATE TABLE x(id int);COMMIT;COMMIT;','BEGIN;SAVEPOINT x;COMMIT;','BEGIN;ROLLBACK;COMMIT;',"BEGIN;\n\\i elsewhere.sql\nCOMMIT;"]){assert.throws(()=>parseCommonSql(sql),/COMMON_SQL_/);}
 assert.throws(()=>parseCommonSql('BEGIN;CREATE TABLE hidden.x(id int);COMMIT;'),/COMMON_SQL_NONPUBLIC_TABLE/);
});
test('a changed payload, manifest or escaping symlink is refused before obtaining a database connection',async()=>{
 const root=path.resolve(import.meta.dirname,'../..');let connections=0;const pool={connect(){connections++;throw Error('DATABASE_MUST_NOT_CONNECT');}};
 for(const kind of ['payload','manifest','symlink']){
  const target=await fs.mkdtemp(path.join(os.tmpdir(),'common-catalog-'));await fs.mkdir(path.join(target,'apps/api'),{recursive:true});
  for(const directory of ['migrations','common-schema'])await fs.cp(path.join(root,'apps/api',directory),path.join(target,'apps/api',directory),{recursive:true});
  if(kind==='payload')await fs.appendFile(path.join(target,'apps/api/common-schema/units/common-0076-operator-audit.sql'),'-- changed\n');
  if(kind==='manifest')await fs.appendFile(path.join(target,'apps/api/common-schema/manifest.json'),' ');
  if(kind==='symlink'){const p=path.join(target,'apps/api/migrations/0001_schema_migrations.sql'),outside=target+'-outside.sql';await fs.writeFile(outside,'BEGIN;COMMIT;');await fs.unlink(p);await fs.symlink(outside,p);}
  await assert.rejects(applyCommonSchema({pool,root:target}),new RegExp(kind==='manifest'?'COMMON_MANIFEST_CHANGED':kind==='payload'?'COMMON_PAYLOAD_CHANGED':'COMMON_PAYLOAD_PATH_ESCAPE'));
 }
 assert.equal(connections,0);
});
