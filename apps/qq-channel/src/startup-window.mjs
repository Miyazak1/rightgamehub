import {assertPublicWorkAdmission} from '../../../shared/publication-fence.mjs';

// Entrypoint-only guard before binding sockets, initializing schemas or polling
// old queues. A stopped process's queued/uncertain work needs explicit review.
export async function assertQQStartupWindow({pool}) {
  const client=await pool.connect();let transaction=false,destroy=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');transaction=true;
    await client.query("SET LOCAL statement_timeout='5s'");await assertPublicWorkAdmission(client);
    const counts={messages:0,taskLinks:0};
    if((await client.query("SELECT to_regclass('mooyu_qq.messages') IS NOT NULL AS present")).rows[0]?.present){
      counts.messages=(await client.query("SELECT count(*)::int n FROM mooyu_qq.messages WHERE status NOT IN ('delivered','failed')")).rows[0]?.n;
    }
    if((await client.query("SELECT to_regclass('mooyu_qq.agent_links') IS NOT NULL AS present")).rows[0]?.present){
      counts.taskLinks=(await client.query('SELECT count(*)::int n FROM mooyu_qq.agent_links WHERE task_id IS NOT NULL AND NOT task_settled')).rows[0]?.n;
    }
    if(Object.values(counts).some(n=>!Number.isSafeInteger(n)||n<0))throw Object.assign(Error('QQ_PUBLIC_STARTUP_PROOF_INVALID'),{code:'QQ_PUBLIC_STARTUP_PROOF_INVALID'});
    await client.query('ROLLBACK');transaction=false;
    if(Object.values(counts).some(n=>n>0))throw Object.assign(Error('QQ_PUBLIC_RETAINED_WORK_REVIEW_REQUIRED'),{code:'QQ_PUBLIC_RETAINED_WORK_REVIEW_REQUIRED',counts});
    return {clear:true,counts,readOnly:true,oldTasksRetried:false};
  }catch(error){if(transaction)await client.query('ROLLBACK').catch(()=>{destroy=true;});throw error;}
  finally{client.release(destroy);}
}
