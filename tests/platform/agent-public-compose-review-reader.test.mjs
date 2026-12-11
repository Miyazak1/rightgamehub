import test from'node:test';import assert from'node:assert/strict';
import{PublicComposeReviewReader}from'../../scripts/agent-public-compose-review-reader.mjs';
const db={container:'owned-fixture-db',user:'fixture_user',database:'fixture_db'};
test('the review adapter never manufactures a host runner or accepts an invalid record',()=>{
 for(const args of[['fixture'],['fixture',{}],['fixture',{run:'docker'}],['',{run:()=>{}}],[null,{run:()=>{}}]])assert.throws(()=>new PublicComposeReviewReader(...args),/EXPLICIT_COMPOSE_REVIEW_RUNNER_REQUIRED/);
});
test('mutation statements and a writable override are refused before the supplied capability is called',()=>{
 let calls=0;const r=new PublicComposeReviewReader('fixture',{run:()=>{calls++;return'0';}});
 for(const sql of['UPDATE x SET y=1','SELECT 1; DELETE FROM x','SELECT pg_sleep(1);','WITH x AS (SELECT 1) SELECT * FROM x','SELECT 1 -- DROP TABLE x'])assert.throws(()=>r.sql(db,sql),/READONLY_SQL_REQUIRED/);
 assert.throws(()=>r.sql(db,'SELECT 1',{readonly:false}),/READONLY_SQL_REQUIRED/);assert.equal(calls,0);
});
test('identifier and relation injection are rejected before the supplied capability is called',()=>{
 let calls=0;const r=new PublicComposeReviewReader('fixture',{run:()=>{calls++;return'0';}});
 for(const bad of[{...db,user:'a;bad'},{...db,database:'a\nother'},{...db,container:'bad name'}])assert.throws(()=>r.sql(bad,'SELECT 1'),/DATABASE_IDENTIFIER_INVALID/);
 for(const table of["x'); DELETE FROM x;--",'public..x','AQuotedName',''])assert.throws(()=>r.exists(db,table),/COMPOSE_REVIEW_TABLE_REQUIRED/);assert.throws(()=>r.inspect('bad\nname'),/COMPOSE_REVIEW_CONTAINER_REQUIRED/);assert.equal(calls,0);
});
test('read SQL always binds the reviewed database and exact read-only timeout options',()=>{
 const calls=[],r=new PublicComposeReviewReader('fixture',{run:(args,options)=>{calls.push({args,options});return args.at(-1).includes('to_regclass')?'1':'{"count":0}';}});
 assert.deepEqual(r.jsonSQL(db,'SELECT count(*) FROM x'),{count:0});assert.equal(r.exists(db,'public.x'),true);
 for(const{args}of calls){assert.deepEqual(args.slice(0,4),['exec','-e','PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000',db.container]);assert.deepEqual(args.slice(4,12),['psql','-X','-U',db.user,'-d',db.database,'-At','-v']);assert.equal(args.at(-2),'-c');}
});
test('inspection must return exactly one object and cannot hide a missing or ambiguous container',()=>{
 const seen=[],r=new PublicComposeReviewReader('fixture',{run:args=>{seen.push(args);return'[{"Id":"owned"}]';}});assert.deepEqual(r.inspect('owned-fixture'),{Id:'owned'});assert.deepEqual(seen,[['inspect','owned-fixture']]);
 for(const value of['[]','[{},{}]','null','[null]','[[]]','"object"'])assert.throws(()=>new PublicComposeReviewReader('fixture',{run:()=>value}).inspect('owned'),/COMPOSE_REVIEW_INSPECTION_REQUIRED/);
});
test('an absent or empty SQL response never becomes an idle zero-count window',()=>{
 for(const result of[undefined,null,'',' \n\t',0]){const r=new PublicComposeReviewReader('fixture',{run:()=>result});assert.throws(()=>r.sql(db,'SELECT count(*) FROM x'),/COMPOSE_REVIEW_SQL_RESULT_REQUIRED/);assert.throws(()=>r.exists(db,'public.x'),/COMPOSE_REVIEW_SQL_RESULT_REQUIRED/);}
 assert.equal(new PublicComposeReviewReader('fixture',{run:()=>'0'}).sql(db,'SELECT count(*) FROM x'),'0');
});
