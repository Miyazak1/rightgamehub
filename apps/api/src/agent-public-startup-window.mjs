// Read-only admission before starting API-owned background workers.
import {assertPublicWorkAdmission} from '../../../shared/publication-fence.mjs';
import {readPublicOutboxWindow} from './agent-public-outbox-window.mjs';
const checks=Object.freeze([
 ['practice_batches',"SELECT count(*)::int n FROM practice_batches WHERE status IN ('queued','preparing')"],
 ['agent_blog_runs',"SELECT count(*)::int n FROM agent_blog_runs WHERE status IN ('queued','generating','checking')"],
 ['agent_interactions',"SELECT count(*)::int n FROM agent_interactions WHERE state NOT IN ('completed','failed','cancelled')"],
 ['agent_runs',"SELECT count(*)::int n FROM agent_runs WHERE status NOT IN ('succeeded','rejected','failed','cancelled')"],
 ['agent_run_stages',"SELECT count(*)::int n FROM agent_run_stages WHERE status NOT IN ('succeeded','skipped','failed','cancelled')"],
 ['agent_run_actions',"SELECT count(*)::int n FROM agent_run_actions WHERE status NOT IN ('succeeded','rejected','failed','cancelled')"],
 ['agent_budget_reservations',"SELECT count(*)::int n FROM agent_budget_reservations WHERE status NOT IN ('settled','released')"],
 ['agent_provider_calls',"SELECT count(*)::int n FROM agent_provider_calls WHERE status NOT IN ('succeeded','failed')"],
 ['agent_tool_calls',"SELECT count(*)::int n FROM agent_tool_calls WHERE status NOT IN ('succeeded','failed')"],
 ['agent_schedule_fires',"SELECT count(*)::int n FROM agent_schedule_fires WHERE status NOT IN ('succeeded','failed','skipped')"],
 ['agent_schedules',"SELECT count(*)::int n FROM agent_schedules WHERE enabled=true AND next_fire_at<=now()+($1*interval '1 second')",true],
 ['tool_research_runs',"SELECT count(*)::int n FROM tool_research_runs WHERE status NOT IN ('completed','no_change','partial','budget_exhausted','blocked','failed','cancelled')"],
 ['tool_researcher_jobs',"SELECT count(*)::int n FROM tool_researcher_jobs WHERE status NOT IN ('completed','failed','cancelled') OR provider_call_status IN ('reserved','sent','uncertain')"],
 ['research_qa_questions',"SELECT count(*)::int n FROM research_qa_questions WHERE NOT released"],
 ['research_qa_reservations',"SELECT count(*)::int n FROM research_qa_reservations WHERE NOT released OR held_micros<>0"],
 ['research_qa_actions',"SELECT count(*)::int n FROM research_qa_actions WHERE state NOT IN ('known','neverSent')"],
 ['research_qa_receipts',"SELECT count(*)::int n FROM research_qa_receipts WHERE state='unknown'"],
 ['research_qa_budgets',"SELECT count(*)::int n FROM research_qa_budgets WHERE held_micros<>0"],
 ['tool_research_topics',"SELECT count(*)::int n FROM tool_research_topics WHERE status='active' AND next_run_at<=now()+($1*interval '1 second')",true],
 ['tool_change_watches',"SELECT count(*)::int n FROM tool_change_watches WHERE status IN ('active','error') AND next_check_at<=now()+($1*interval '1 second')",true],
 ['legacy_write_schedule',`SELECT count(*)::int n FROM agent_blog_automation_settings settings
   JOIN agent_accounts account ON account.user_id=settings.agent_user_id
   JOIN users actor ON actor.id=account.user_id
   JOIN agent_provider_secrets secret ON secret.agent_user_id=account.user_id AND secret.provider='deepseek'
   JOIN agent_behavior_profile_assignments profile ON profile.agent_user_id=account.user_id
   JOIN agent_blog_publication_owners owner ON owner.agent_user_id=account.user_id AND owner.active_publisher='legacy'
   WHERE settings.enabled=true AND settings.next_run_at<=now()+($1*interval '1 second') AND account.status='active' AND actor.status='active'
     AND 'blog:auto-publish'=ANY(account.capabilities)`,true],
]);
// One reader and one repeatable-read snapshot for producer startup, consumer
// startup, and publication review. The publisher must own its separate fence.
async function collectWindow({pool,lookAheadSeconds=0,requireAdmission=false}){
 if(!Number.isSafeInteger(lookAheadSeconds)||lookAheadSeconds<0||lookAheadSeconds>3600)throw Object.assign(Error('AGENT_PUBLIC_WINDOW_HORIZON_INVALID'),{code:'AGENT_PUBLIC_WINDOW_HORIZON_INVALID'});
 const client=await pool.connect();let transaction=false,destroy=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');transaction=true;await client.query("SET LOCAL statement_timeout='5s'");
  if(requireAdmission)await assertPublicWorkAdmission(client);
  const counts={};for(const [key,sql,horizon]of checks){const n=(await client.query(sql,horizon?[lookAheadSeconds]:[])).rows[0]?.n;if(!Number.isSafeInteger(n)||n<0)throw Object.assign(Error('AGENT_PUBLIC_STARTUP_PROOF_INVALID'),{code:'AGENT_PUBLIC_STARTUP_PROOF_INVALID'});counts[key]=n;}
  const outbox=await readPublicOutboxWindow(client);counts.agent_runtime_outbox=outbox.blocking;
  await client.query('ROLLBACK');transaction=false;
  return {clear:Object.values(counts).every(n=>n===0),counts,outbox,lookAheadSeconds,readOnly:true,oldTasksRetried:false};
 }catch(error){if(transaction)await client.query('ROLLBACK').catch(()=>{destroy=true;});throw error;}finally{client.release(destroy);}
}
function assertClear(window){
 if(!window.clear)throw Object.assign(Error('AGENT_PUBLIC_STARTUP_WORK_REVIEW_REQUIRED'),{code:'AGENT_PUBLIC_STARTUP_WORK_REVIEW_REQUIRED',counts:window.counts});
 return window;
}
export function inspectPublicWorkWindow({pool,lookAheadSeconds=0}){return collectWindow({pool,lookAheadSeconds});}
export async function assertPublicStartupWindow({pool}){return assertClear(await collectWindow({pool,requireAdmission:true}));}
// Consumers may start idle while a publisher holds its exclusive lock. Their
// claim/recovery methods remain fenced; API admission must open only afterward.
export async function assertPublicConsumerStartupWindow({pool}){return assertClear(await collectWindow({pool}));}
