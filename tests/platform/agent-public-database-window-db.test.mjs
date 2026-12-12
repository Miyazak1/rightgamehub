import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {randomBytes} from 'node:crypto';
import {acquirePublicReleaseFence} from '../../shared/publication-fence.mjs';
import {inspectPublicationDatabaseWindow} from '../../scripts/agent-public-database-window.mjs';
const url=new URL(process.env.QA_LEDGER_TEST_URL??'postgresql://invalid/invalid');
assert.equal(process.env.QA_LEDGER_TEST_ISOLATED,'1');assert.equal(url.hostname,'127.0.0.1');assert.equal(url.username,'qa_ledger_test');assert.match(url.pathname,/^\/qa_ledger_test_[a-f0-9]{32}$/);
const {Pool}=createRequire('/app/apps/api/package.json')('pg'),admin=new Pool({connectionString:url.href,max:1});
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('ordinary-role database visibility, prepared transactions and owner loss all block uncertain publication windows',{timeout:60000},async t=>{
 const suffix=randomBytes(8).toString('hex'),user='qa_quiet_'+suffix,other='qa_quiet_other_'+suffix,names=['qa_quiet_api_'+suffix,'qa_quiet_qq_'+suffix];
 const pools=[];let fence,external;
 await admin.query('CREATE ROLE '+user+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');await admin.query('CREATE ROLE '+other+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS');
 try{
  for(const name of names){await admin.query('CREATE DATABASE '+name+' OWNER '+user);const u=new URL(url);u.username=user;u.pathname='/'+name;pools.push(new Pool({connectionString:u.href,max:4}));}
  for(const p of pools)await p.query("CREATE TABLE retained_evidence(id integer PRIMARY KEY,value text NOT NULL);INSERT INTO retained_evidence VALUES(1,'local retained fixture')");
  const before=await Promise.all(pools.map(p=>p.query('TABLE retained_evidence'))),[apiPool,qqPool]=pools;
  fence=await acquirePublicReleaseFence({apiPool,qqPool});
  const scope={api:{pool:apiPool,database:names[0],user,allowedIdleAddresses:['127.0.0.1']},qq:{pool:qqPool,database:names[1],user,allowedIdleAddresses:['127.0.0.1']},get fence(){return fence;}};
  await t.test('two real owner sessions and permitted idle sockets pass without changing data',async()=>{const window=await inspectPublicationDatabaseWindow(scope);assert.equal(window.clear,true);assert.equal(window.databaseWrites,false);assert.equal(window.crossDatabaseAtomic,false);});
  await t.test('an idle transaction from a paused writer is not mistaken for quiescence',async()=>{
   const c=await apiPool.connect();try{await c.query('BEGIN READ ONLY');const window=await inspectPublicationDatabaseWindow(scope);assert.equal(window.clear,false);assert.equal(window.databases.api.counts.openTransactions,1);}finally{await c.query('ROLLBACK');c.release();}
  });
  await t.test('an active read query is conservatively blocked, without cancellation',async()=>{
   const c=await qqPool.connect();try{const query=c.query('SELECT pg_sleep(0.5)');await delay(30);assert.equal((await inspectPublicationDatabaseWindow(scope)).clear,false);await query;}finally{c.release();}
  });
  await t.test('a hidden different-role session cannot pass merely by using the expected address',async()=>{
   const u=new URL(url);u.username=other;u.pathname='/'+names[0];external=new Pool({connectionString:u.href,max:1});await external.query('SELECT 1');
   const window=await inspectPublicationDatabaseWindow(scope);assert.equal(window.clear,false);assert.equal(window.databases.api.counts.unknownSessions,1);await external.end();external=null;
  });
  await t.test('prepared transactions are counted and never committed or rolled back by the inspector',async()=>{
   const c=await apiPool.connect(),gid='qa_quiet_'+suffix;let prepared=false;try{await c.query('BEGIN');await c.query("UPDATE retained_evidence SET value='uncommitted fixture' WHERE id=1");await c.query("PREPARE TRANSACTION '"+gid+"'");prepared=true;
    const window=await inspectPublicationDatabaseWindow(scope);assert.equal(window.clear,false);assert.equal(window.databases.api.counts.preparedTransactions,1);
    assert.equal((await c.query('TABLE retained_evidence')).rows[0].value,'local retained fixture');
   }finally{if(prepared)await c.query("ROLLBACK PREPARED '"+gid+"'");else await c.query('ROLLBACK');c.release();}
  });
  await t.test('incorrect database identity and lost owner fail closed',async()=>{
   await assert.rejects(inspectPublicationDatabaseWindow({...scope,api:{...scope.api,user:other}}),/IDENTITY_CHANGED/);
   const owner=(await admin.query(`SELECT pid FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock' AND database=(SELECT oid FROM pg_database WHERE datname=$1)`,[names[0]])).rows[0];
   await admin.query('SELECT pg_terminate_backend($1)',[owner.pid]);await delay(30);await assert.rejects(inspectPublicationDatabaseWindow(scope),/OWNERSHIP_LOST/);
  });
  assert.deepEqual((await Promise.all(pools.map(p=>p.query('TABLE retained_evidence')))).map(r=>r.rows),before.map(r=>r.rows));
 }finally{
  await external?.end();await fence?.release().catch(()=>{});for(const p of pools)await p.end();
  for(const name of names)await admin.query('DROP DATABASE '+name+' WITH (FORCE)');await admin.query('DROP ROLE '+user);await admin.query('DROP ROLE '+other);await admin.end();
 }
});
