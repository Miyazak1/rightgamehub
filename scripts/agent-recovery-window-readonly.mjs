// Diagnosis only. Does not change or bypass the existing release-window gate.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const countValue=n=>{if(!Number.isSafeInteger(n)||n<0)throw Error('INVALID_WINDOW_COUNT');return n;};
export function outboxBlockerSQL(entrySQL) {
  const m=entrySQL.match(/count\(\*\) FILTER\(WHERE ([\s\S]+)\)\) FROM agent_runtime_outbox o ([\s\S]+)$/);
  if(!m||!m[1].startsWith('coalesce(')||!m[1].endsWith(')'))throw Error('PINNED_OUTBOX_PREDICATE_REQUIRED');
  return `SELECT COALESCE(json_agg(t),'[]'::json) FROM (
SELECT count(*)::int AS count,q.event_state,q.event_type,q.attempts,q.run_state,q.workflow_key,q.workflow_version,q.stage_key,q.stage_state,
q.run_present,q.run_finished,q.stage_present,q.stage_finished,q.event_lease_present,q.stage_lease_present,q.payload_matches,
min(q.created_at) AS oldest_at,max(q.created_at) AS newest_at
FROM (SELECT (${m[1]}) AS retained,o.status AS event_state,o.event_type,o.attempts,r.status AS run_state,r.workflow_key,r.workflow_version,
s.stage_key,s.status AS stage_state,r.id IS NOT NULL AS run_present,r.finished_at IS NOT NULL AS run_finished,
s.id IS NOT NULL AS stage_present,s.finished_at IS NOT NULL AS stage_finished,
(o.lease_until IS NOT NULL OR o.lease_token IS NOT NULL) AS event_lease_present,
(s.lease_until IS NOT NULL OR s.lease_token IS NOT NULL OR s.leased_by IS NOT NULL OR s.attempt_started_at IS NOT NULL) AS stage_lease_present,
coalesce(o.payload_json->>'runId'=r.id::text AND o.payload_json->>'stageId'=s.id::text AND o.payload_json->>'stageKey'=s.stage_key,false) AS payload_matches,
o.created_at FROM agent_runtime_outbox o ${m[2]}) q WHERE NOT q.retained
GROUP BY q.event_state,q.event_type,q.attempts,q.run_state,q.workflow_key,q.workflow_version,q.stage_key,q.stage_state,
q.run_present,q.run_finished,q.stage_present,q.stage_finished,q.event_lease_present,q.stage_lease_present,q.payload_matches
ORDER BY count(*) DESC LIMIT 21) t`;
}
const safeGroup=row=>Object.fromEntries(Object.entries(row).filter(([key])=>['count','state','oldest_at','newest_at','newest_updated_at','event_state','event_type','attempts','run_state','workflow_key','workflow_version','stage_key','stage_state','run_present','run_finished','stage_present','stage_finished','event_lease_present','stage_lease_present','payload_matches'].includes(key)).map(([key,value])=>[key,
  value===null||typeof value==='boolean'||Number.isSafeInteger(value)?value:
  typeof value==='string'&&(/^[A-Za-z0-9_.:-]{1,120}$/.test(value)||/^\d{4}-\d\d-\d\d[T ][\d:.+Z-]+$/.test(value))?value:'[redacted]']));
export async function collectWindowDiagnostic(io,emit=()=>{}) {
  const counts=[],errors=[];
  for(const [database,table,where,optional] of io.queries) {
    try {
      if(!await io.exists(database,table)) {
        const row={database,table,missing:true,optional:optional===true};counts.push(row);emit({section:'windowCount',...row});
        if(!optional)errors.push({database,table,code:'REQUIRED_LEDGER_MISSING'});continue;
      }
      const proof=table==='agent_runtime_outbox'?await io.outbox():null;
      const count=countValue(proof?proof.blocking:await io.count(database,table,where));
      const row={database,table,count,...(proof?{total:countValue(proof.total),retained:countValue(proof.retained)}:{})};
      counts.push(row);emit({section:'windowCount',...row});
      if(count>0) {
        try {
          const groups=await io.details(database,table,where);
          if(!Array.isArray(groups)||groups.length>21)throw Error('INVALID_GROUP_RESULT');
          const truncated=groups.length>20;
          emit({section:'blockingGroups',database,table,groups:groups.slice(0,20).map(safeGroup),truncated});
        }catch { errors.push({database,table,code:'DETAIL_READ_FAILED'}); }
      }
    }catch { errors.push({database,table,code:'WINDOW_READ_FAILED'});emit({section:'windowCount',database,table,readFailed:true}); }
  }
  let upcoming=null;
  try { upcoming=countValue(await io.upcoming());emit({section:'upcomingSchedules',withinSeconds:180,count:upcoming}); }
  catch { errors.push({code:'SCHEDULE_READ_FAILED'}); }
  const blockers=counts.filter(c=>c.count>0).map(({database,table,count})=>({database,table,count}));
  return {result:blockers.length||errors.length||upcoming!==0?'QQ_DRILL_WINDOW_READONLY_REVIEW_REQUIRED':'QQ_DRILL_WINDOW_NO_BLOCKERS_OBSERVED',
    blocking:blockers,errors,upcomingSchedules:upcoming,atomicAcrossTables:false,gateUnchanged:true,drillApproved:false,
    faultInjected:false,servicesRestarted:false,eventsModified:false,configurationWritten:false,locksModified:false,
    tasksRetried:false,modelsInvoked:false,messagesSent:false,loginOrQrRequested:false,rawContentOrCredentialsPrinted:false};
}

export function diagnosticShell() {
  return `#!/usr/bin/env bash
set -euo pipefail
umask 077
bundle=/www/backup/gamehub/agent-recovery-drills-20261203
cd "$bundle"
sha256sum --check SHA256SUMS
shopt -s nullglob
reports=(/www/backup/gamehub/agent-unified-review-20261202-*/preparation-report.json)
if (( \${#reports[@]} != 1 )); then echo UNIQUE_REVIEW_DIRECTORY_REQUIRED; exit 2; fi
report=\${reports[0]}
runtime=$(awk -F '"' '$2=="nodeRuntime" {print $4; exit}' "$report")
node_hash=$(awk -F '"' '$2=="nodeSha256" {print $4; exit}' "$report")
[[ "$node_hash" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\\n' "$node_hash" "$runtime" | sha256sum --check --status -
nice -n 10 "$runtime" --input-type=module - "$report" "$bundle" <<'QQ_WINDOW_DIAGNOSTIC_READONLY'
import path from 'node:path';import {pathToFileURL} from 'node:url';
const emit=v=>console.log(JSON.stringify(v));
const countValue=${countValue.toString()};
const safeGroup=${safeGroup.toString()};
${outboxBlockerSQL.toString()}
${collectWindowDiagnostic.toString()}
try {
 const {context,sql,sqlJSON}=await import(pathToFileURL(path.join(process.argv[3],'scripts/agent-recovery-drill-common.mjs')).href);
 const ctx=await context(process.argv[2]);
 const {WINDOW_QUERIES}=await import(pathToFileURL(path.join(ctx.p.releaseDirectory,'scripts/agent-server-cutover.mjs')).href);
 const {ENTRY_OUTBOX_SQL,assessEntryOutbox}=await import(pathToFileURL(path.join(ctx.p.releaseDirectory,'scripts/agent-production-entry-window.mjs')).href);
 const result=await collectWindowDiagnostic({queries:WINDOW_QUERIES,
  exists:(role,t)=>sql(ctx.db[role],"SELECT to_regclass('"+t+"') IS NOT NULL")==='t',
  count:(role,t,w)=>Number(sql(ctx.db[role],'SELECT count(*) FROM '+t+' t WHERE '+w)),
  outbox:()=>assessEntryOutbox(sqlJSON(ctx.db.api,ENTRY_OUTBOX_SQL)),
  details:(role,t,w)=>sqlJSON(ctx.db[role],t==='agent_runtime_outbox'?outboxBlockerSQL(ENTRY_OUTBOX_SQL):
   "SELECT COALESCE(json_agg(g),'[]'::json) FROM (SELECT COALESCE(to_jsonb(t)->>'status',to_jsonb(t)->>'state','unknown') AS state,count(*)::int AS count,min(COALESCE(to_jsonb(t)->>'created_at',to_jsonb(t)->>'reserved_at')) AS oldest_at,max(to_jsonb(t)->>'updated_at') AS newest_updated_at FROM "+t+' t WHERE '+w+" GROUP BY 1 ORDER BY count(*) DESC LIMIT 21) g"),
  upcoming:()=>Number(sql(ctx.db.api,"SELECT count(*) FROM agent_schedules WHERE enabled AND next_fire_at<=now()+interval '3 minutes'"))},emit);
 ctx.assertPreserved();emit({...result,productionIdentityAndConfigurationPreserved:true});
}catch { emit({result:'QQ_WINDOW_DIAGNOSTIC_READ_FAILED',servicesRestarted:false,faultInjected:false,tasksRetried:false,configurationWritten:false,rawContentOrCredentialsPrinted:false});process.exitCode=1; }
QQ_WINDOW_DIAGNOSTIC_READONLY
`;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
  const out=path.resolve(process.argv[2]??'');
  if(!/^E:\\CodexData\\(?:temp|build\\Right)\\/i.test(out))throw Error('E_OUTPUT_REQUIRED');
  fs.writeFileSync(out,diagnosticShell().replace(/\r\n/g,'\n'),{flag:'wx'});console.log(out);
}
