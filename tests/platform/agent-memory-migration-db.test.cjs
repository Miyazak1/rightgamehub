const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID,randomBytes}=require('node:crypto'),{createRequire}=require('node:module');
test('memory-only migration adds 0167 once to an existing 0166 database and preserves existing rows',async()=>{
 const url=new URL(process.env.QA_LEDGER_TEST_URL??'postgresql://invalid/invalid');
 assert.equal(process.env.QA_LEDGER_TEST_ISOLATED,'1');assert.match(url.pathname,/^\/qa_ledger_test_[a-f0-9]{32}$/);assert.equal(url.hostname,'127.0.0.1');
 const {Pool}=createRequire('/app/apps/api/package.json')('pg'),admin=new Pool({connectionString:url.href,max:1}),name='qa_ledger_test_migration_'+randomBytes(16).toString('hex');let pool,created=false;
 try{
  assert.match(name,/^qa_ledger_test_migration_[a-f0-9]{32}$/);await admin.query('CREATE DATABASE '+name);created=true;url.pathname='/'+name;pool=new Pool({connectionString:url.href,max:2});
  // This is compatibility for the original 0166/0169 family, not the public
  // stream. Its immutable historical DDL is a QA-only, read-only fixture mount.
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'entry-migration-')),source=process.env.COMMON_LEGACY_FIXTURE_CATALOG,catalog=await fs.mkdtemp(path.join(os.tmpdir(),'entry-through-167-'));assert.equal(source,'/legacy-fixture');
  for(const file of(await fs.readdir(source)).filter(x=>/^\d{4}_.*\.sql$/.test(x)&&Number(x.slice(0,4))<=167))await fs.copyFile(path.join(source,file),path.join(catalog,file));
  for(const file of(await fs.readdir(source)).filter(x=>/^\d{4}_.*\.sql$/.test(x)&&Number(x.slice(0,4))<167))await fs.copyFile(path.join(source,file),path.join(dir,file));
  const {applyMigrations}=await import('/app/apps/api/src/migrations.mjs'),{applyMemoryMigration}=await import('/app/scripts/migrate-agent-memory-only.mjs');
  assert.equal((await applyMigrations(pool,dir)).total,166);
  const id=randomUUID();await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Retained local migration data','user')",[id]);
  const before=(await pool.query('SELECT to_jsonb(t) value FROM users t ORDER BY id')).rows;
  assert.deepEqual(await applyMemoryMigration(pool,catalog),{applied:['0167_agent_memory_lifecycle.sql'],total:167});
  assert.deepEqual(await applyMemoryMigration(pool,catalog),{applied:[],total:167});
  assert.deepEqual((await pool.query('SELECT to_jsonb(t) value FROM users t ORDER BY id')).rows,before);
  assert.equal((await pool.query('SELECT count(*)::int n FROM agent_memory_entries')).rows[0].n,0);
  assert.equal((await applyMigrations(pool,source)).total,169);assert.equal((await applyMigrations(pool,source)).applied.length,0);
  assert.deepEqual((await pool.query('SELECT to_jsonb(t) value FROM users t ORDER BY id')).rows,before);
  for(const table of ['agent_shared_sessions','agent_shared_session_members','agent_shared_session_messages','agent_shared_session_events','agent_conversation_summaries','agent_session_modes','agent_session_mode_turns','agent_session_mode_controls'])assert.equal((await pool.query('SELECT count(*)::int n FROM '+table)).rows[0].n,0);
 }finally{await pool?.end();if(created)await admin.query('DROP DATABASE '+name);await admin.end();}
});
