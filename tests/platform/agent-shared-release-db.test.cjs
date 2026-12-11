const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID,randomBytes}=require('node:crypto'),{createRequire}=require('node:module');
test('packaged shared migration preserves exact 166 through 169 baselines and rolls back the entire missing suffix on a 169 collision',{timeout:180000},async()=>{
 const url=new URL(process.env.QA_LEDGER_TEST_URL??'postgresql://invalid/invalid');
 assert.equal(process.env.QA_LEDGER_TEST_ISOLATED,'1');assert.equal(url.hostname,'127.0.0.1');assert.match(url.pathname,/^\/qa_ledger_test_[a-f0-9]{32}$/);
 const {Pool}=createRequire('/app/apps/api/package.json')('pg'),admin=new Pool({connectionString:url.href,max:1});
 const {applyMigrations}=await import('/app/apps/api/src/migrations.mjs'),{applySharedMigration}=await import('/app/scripts/migrate-agent-shared-only.mjs');
 // Retain the original sequential migration family only in an explicit QA
 // fixture. The strict public stream is validated by its own contract suites.
 const source=process.env.COMMON_LEGACY_FIXTURE_CATALOG;assert.equal(source,'/legacy-fixture');const all=(await fs.readdir(source)).filter(f=>/^\d{4}_.*\.sql$/.test(f));let databases=0,oldTablesVerified=0;
 const snapshot=async pool=>{const names=(await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'schema_migrations' ORDER BY tablename")).rows;const hashes={};for(const{tablename}of names)hashes[tablename]=(await pool.query('SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,\'[]\')) h FROM "'+tablename.replaceAll('"','""')+'" t')).rows[0].h;return hashes;};
 try{
  for(const baseline of[166,167,168,169]){
   const name='qa_ledger_test_shared_'+randomBytes(16).toString('hex');await admin.query('CREATE DATABASE '+name);databases++;const local=new URL(url);local.pathname='/'+name;const pool=new Pool({connectionString:local.href,max:2});
   try{
    const prefix=await fs.mkdtemp(path.join(os.tmpdir(),'shared-prefix-'));for(const f of all.filter(f=>Number(f.slice(0,4))<=baseline))await fs.copyFile(path.join(source,f),path.join(prefix,f));
    assert.equal((await applyMigrations(pool,prefix)).total,baseline);await pool.query("INSERT INTO users(id,display_name,role)VALUES($1,'Retained original fixture','user')",[randomUUID()]);
    const before=await snapshot(pool),result=await applySharedMigration(pool,source);assert.equal(result.total,169);assert.equal(result.applied.length,169-baseline);
    const after=await snapshot(pool);for(const [table,digest]of Object.entries(before)){assert.equal(after[table],digest,table);oldTablesVerified++;}
    assert.deepEqual(await applySharedMigration(pool,source),{applied:[],total:169});assert.deepEqual(await snapshot(pool),after);
    for(const table of['agent_session_modes','agent_session_mode_turns','agent_session_mode_controls'])assert.equal((await pool.query('SELECT count(*)::int n FROM '+table)).rows[0].n,0);
    await pool.query("UPDATE schema_migrations SET checksum_sha256=repeat('0',64) WHERE version='0169'");await assert.rejects(applySharedMigration(pool,source),/ENTRY_SHARED_SCHEMA_CHECKSUM_MISMATCH/);
   }finally{await pool.end();await admin.query('DROP DATABASE '+name);}
  }
  const name='qa_ledger_test_shared_'+randomBytes(16).toString('hex');await admin.query('CREATE DATABASE '+name);databases++;const local=new URL(url);local.pathname='/'+name;const pool=new Pool({connectionString:local.href,max:2});
  try{
   const prefix=await fs.mkdtemp(path.join(os.tmpdir(),'shared-atomic-'));for(const f of all.filter(f=>Number(f.slice(0,4))<=166))await fs.copyFile(path.join(source,f),path.join(prefix,f));await applyMigrations(pool,prefix);
   await pool.query('CREATE TABLE agent_session_modes(collision boolean)');await assert.rejects(applySharedMigration(pool,source));
   assert.equal((await pool.query('SELECT count(*)::int n FROM schema_migrations')).rows[0].n,166);assert.equal((await pool.query("SELECT to_regclass('agent_memory_entries') x")).rows[0].x,null);
   assert.equal((await pool.query("SELECT to_regclass('agent_shared_sessions') x")).rows[0].x,null);
  }finally{await pool.end();await admin.query('DROP DATABASE '+name);}
  console.log(JSON.stringify({result:'PACKAGED_SHARED_MIGRATION_ACCEPTED',databases,oldTablesVerified,atomicFailureRolledBack:true,oldLiveDatabasesTouched:false}));
 }finally{await admin.end();}
});
