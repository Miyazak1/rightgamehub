import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {OUTBOX_WINDOW_SQL,outboxClassificationSQL,collectOutboxClassification} from '../../scripts/agent-public-historical-outbox-classification.mjs';
import {WS_OUTBOX_WINDOW_SQL} from '../../scripts/qq-websocket-window-policy.mjs';
const provided=process.env.QA_LEDGER_TEST_ISOLATED==='1'&&Boolean(process.env.QA_LEDGER_TEST_URL);
test('real isolated PostgreSQL classifies retained, terminal, active, orphan and mismatched events without writes',
 {skip:!provided&&process.env.QQ_OUTBOX_READONLY_DB_TEST!=='1'},async()=>{
 const owner=crypto.randomBytes(12).toString('hex'),name='qq-outbox-readonly-qa-'+owner,label='right.qq.outbox.readonly.qa',user='qa_outbox',database='qa_outbox',image='sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe';
 let created=false,pool;
 const docker=(args,input)=>{const r=spawnSync('docker',args,{input,encoding:'utf8',timeout:30000,windowsHide:true,maxBuffer:4*1024**2});assert.equal(r.status,0,'OWN_QA_CONTAINER_COMMAND_FAILED');return r.stdout.trim();};
 const fixtureSQL=async sql=>provided?pool.query(sql):docker(['exec','-i',name,'psql','-X','-U',user,'-d',database,'-At','-v','ON_ERROR_STOP=1'],sql);
 const readSQL=async sql=>{
  assert.match(sql,/^SELECT\b/);assert.doesNotMatch(sql,/;|\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|ANALYZE|SET|RESET)\b/i);
  if(!provided)return docker(['exec','-e','PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000',name,'psql','-X','-U',user,'-d',database,'-At','-v','ON_ERROR_STOP=1','-c',sql]);
  const c=await pool.connect();try{await c.query('BEGIN READ ONLY');const result=await c.query(sql);await c.query('ROLLBACK');const value=Object.values(result.rows[0])[0];return typeof value==='object'?JSON.stringify(value):String(value);}catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
 };
 const read=async()=>{const sql=outboxClassificationSQL(OUTBOX_WINDOW_SQL),value=await readSQL(sql);return collectOutboxClassification({sql(_db,requested){assert.equal(requested,sql);return value;}},null,OUTBOX_WINDOW_SQL,()=>{});};
 const fingerprint=async()=>crypto.createHash('sha256').update(await readSQL("SELECT json_build_array((SELECT json_agg(t ORDER BY id) FROM agent_runs t),(SELECT json_agg(t ORDER BY id) FROM agent_run_stages t),(SELECT json_agg(t ORDER BY id) FROM agent_runtime_outbox t))")).digest('hex');
    const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    let sequence = 0;
    const event = ({ workflow = 'agent.github.search', runState = 'succeeded', stageState = 'succeeded', attempts = 0,
      lease = false, mismatch = false, orphan = false } = {}) => {
      const id = uuid(++sequence), payload = JSON.stringify({ stageId: id, runId: mismatch ? uuid(999999) : id, stageKey: 'verify' });
      return `${orphan ? '' : `INSERT INTO agent_runs VALUES ('${id}','${runState}','${workflow}',${runState === 'running' ? 'NULL' : 'now()'});
        INSERT INTO agent_run_stages(id,run_id,status,stage_key,lease_token,lease_until) VALUES ('${id}','${id}','${stageState}','verify',NULL,NULL);`}
        INSERT INTO agent_runtime_outbox VALUES ('${id}','stage','${id}','stage.available','${payload}'::jsonb,
          '${lease ? 'dispatching' : 'pending'}',${attempts},25,${lease ? `'${id}'` : 'NULL'},${lease ? 'now()' : 'NULL'},NULL,now());`;
    };

 try{
  if(provided){
   const url=new URL(process.env.QA_LEDGER_TEST_URL);assert.equal(url.hostname,'127.0.0.1');assert.equal(decodeURIComponent(url.username),'qa_ledger_test');assert.match(url.pathname,/^\/qa_ledger_test_[a-f0-9]{32}$/);
   const {Pool}=createRequire(new URL('../../apps/api/package.json',import.meta.url))('pg');pool=new Pool({connectionString:url.href,max:1,query_timeout:8000,options:'-c statement_timeout=8000 -c lock_timeout=1000'});assert.equal((await pool.query('SELECT 1 AS n')).rows[0].n,1);
  }else{
   assert.equal(docker(['image','inspect',image,'--format','{{.Id}}']),image);
   docker(['run','-d','--pull','never','--name',name,'--label',label+'='+owner,'--network','none','--restart','no','--memory','384m','--tmpfs','/var/lib/postgresql/data:rw','-e','POSTGRES_USER='+user,'-e','POSTGRES_DB='+database,'-e','POSTGRES_PASSWORD='+crypto.randomBytes(24).toString('hex'),image]);created=true;
   let ready=false;for(let n=0;n<60;n++){const r=spawnSync('docker',['exec',name,'psql','-h','127.0.0.1','-U',user,'-d',database,'-At','-c','SELECT 1'],{encoding:'utf8',windowsHide:true,timeout:10000});if(r.status===0&&r.stdout.trim()==='1'){ready=true;break;}await new Promise(resolve=>setTimeout(resolve,300));}assert(ready,'OWN_QA_DATABASE_NOT_READY');
  }
      // Projection fixture only: these are the production column types used by the read query.
      await fixtureSQL(`CREATE TABLE agent_runs(id uuid PRIMARY KEY,status text,workflow_key text,finished_at timestamptz);
        CREATE TABLE agent_run_stages(id uuid PRIMARY KEY,run_id uuid,status text,stage_key text,lease_token uuid,lease_until timestamptz);
        CREATE TABLE agent_runtime_outbox(id uuid PRIMARY KEY,aggregate_type text,aggregate_id uuid,event_type text,payload_json jsonb,
          status text,attempts integer,max_attempts integer,lease_token uuid,lease_until timestamptz,delivered_at timestamptz,created_at timestamptz);`);
      assert.equal(await readSQL( "SELECT current_setting('transaction_read_only')"), 'on');
      assert.equal((await read()).total, 0);
      const fixtures = [
        ...Array.from({ length: 70 }, () => event({ workflow: 'blog.project.single' })),
        ...Array.from({ length: 69 }, () => event()),
        event({ runState: 'failed', stageState: 'failed' }), event({ runState: 'running', stageState: 'queued' }),
        event({ attempts: 1 }), event({ lease: true, attempts: 1 }), event({ mismatch: true }), event({ orphan: true }),
      ];
      await fixtureSQL(fixtures.join('\n'));
      const before = await fingerprint(), proof = await read();
      const legacy = JSON.parse(await readSQL( OUTBOX_WINDOW_SQL));
      assert.equal(proof.total, 145); assert.equal(proof.retainedCompleted, 70); assert.equal(proof.blocking, 75);
      assert.equal(proof.total, legacy.total); assert.equal(proof.retainedCompleted, legacy.retainedCompleted);
      assert.equal(proof.groups.find(g => g.workflowKey === 'agent.github.search' && g.runState === 'succeeded'
        && g.attempts === 0 && g.stagePresent && g.payloadRunMatches).count, 69);
      assert(proof.groups.some(g => !g.stagePresent)); assert(proof.groups.some(g => !g.payloadRunMatches && g.stagePresent));
      assert(proof.groups.some(g => g.eventLeasePresent)); assert(proof.groups.some(g => g.runState === 'running'));
      assert.equal(await fingerprint(), before); assert.equal(proof.releaseWindowApproved, false);
      await fixtureSQL('ALTER TABLE agent_run_stages ADD COLUMN finished_at timestamptz DEFAULT now(), ADD COLUMN leased_by text, ADD COLUMN attempt_started_at timestamptz');
      const policyRead = async () => JSON.parse(await readSQL( WS_OUTBOX_WINDOW_SQL));
      const policyBefore = await fingerprint();
      assert.deepEqual(await policyRead(), { total: 145, retainedCompleted: 140 });
      assert.equal(await fingerprint(), policyBefore);
      const rejected = [
        event({ workflow: 'unreviewed.workflow' }), event({ runState: 'uncertain' }),
        event({ stageState: 'failed' }),
      ];
      for (const change of ["stage_key='unreviewed'", 'finished_at=NULL',
        "lease_token=id,lease_until=now(),leased_by='fixture'", 'attempt_started_at=now()',
        "finished_at=now()+interval '1 day'"]) {
        rejected.push(event() + `UPDATE agent_run_stages SET ${change} WHERE id='${uuid(sequence)}';`);
      }
      rejected.push(event() + `UPDATE agent_runs SET finished_at=NULL WHERE id='${uuid(sequence)}';`);
      rejected.push(event() + `UPDATE agent_runtime_outbox SET event_type='run.available' WHERE id='${uuid(sequence)}';`);
      rejected.push(event() + `UPDATE agent_runtime_outbox SET delivered_at=now() WHERE id='${uuid(sequence)}';`);
      await fixtureSQL(rejected.join('\n'));
      const rejectedBefore = await fingerprint(), rejectedProof = await policyRead();
      assert.equal(rejectedProof.total, 156); assert.equal(rejectedProof.retainedCompleted, 140);
      assert.equal(await fingerprint(), rejectedBefore);
      await fixtureSQL(Array.from({ length: 81 }, (_, i) => event({ workflow: 'qa.fixture-' + i })).join('\n'));
      const truncatedBefore = await fingerprint(), truncated = await read();
      assert.equal(truncated.total, 237); assert.equal(truncated.groups.length, 80);
      assert.equal(truncated.groupsTruncated, true); assert.equal(truncated.retainedCompleted, 70);
      assert.equal(await fingerprint(), truncatedBefore);

 }finally{
  if(pool)await pool.end();
  if(created){const container=JSON.parse(docker(['inspect',name]))[0];assert.equal(container.Config.Labels[label],owner,'OWN_QA_CONTAINER_REQUIRED');assert.equal(container.Image,image);assert.equal(container.HostConfig.NetworkMode,'none');assert(container.Mounts.every(m=>m.Type==='tmpfs'));docker(['rm','-f',name]);}
 }
});
