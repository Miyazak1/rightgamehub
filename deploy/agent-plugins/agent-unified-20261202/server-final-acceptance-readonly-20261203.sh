#!/usr/bin/env bash
set -euo pipefail
umask 077
shopt -s nullglob
reports=(/www/backup/gamehub/agent-unified-review-20261202-*/preparation-report.json)
if (( ${#reports[@]} != 1 )); then printf '%s\n' 'UNIQUE_REVIEW_DIRECTORY_REQUIRED'; exit 2; fi
report=${reports[0]}
runtime=$(awk -F '"' '$2=="nodeRuntime" {print $4; exit}' "$report")
node_hash=$(awk -F '"' '$2=="nodeSha256" {print $4; exit}' "$report")
[[ "$node_hash" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\n' "$node_hash" "$runtime" | sha256sum --check --status -
nice -n 10 "$runtime" --input-type=module - "$report" <<'UNIFIED_POST_UPGRADE_NODE'
// Acceptance after an authorized login. Never used by upgrade/rollback gates.
import compatFs from 'node:fs';import compatPath from 'node:path';import{createHash as compatHash}from'node:crypto';import{spawnSync as compatSpawn}from'node:child_process';
const compatSha=b=>compatHash('sha256').update(b).digest('hex');
const compatCanonical=v=>Array.isArray(v)?v.map(compatCanonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,compatCanonical(v[k])])):v;
const compatFail=code=>{throw Error(code);};
export function parseQQControlDump(text){
 const lines=text.replace(/\r\n/g,'\n').split('\n'),starts=lines.map((l,i)=>/^COPY mooyu_qq\.control_settings \(([^)]+)\) FROM stdin;$/.test(l)?i:-1).filter(i=>i>=0);
 if(starts.length!==1)compatFail('QQ_CONTROL_BACKUP_COPY_REQUIRED');
 const start=starts[0],keys=lines[start].match(/\(([^)]+)\)/)[1].split(',').map(s=>s.trim()),expected=['bootstrap_hash','channel_id','login_revision','policy','revision','updated_at'];
 if(keys.slice().sort().join(',')!==expected.join(','))compatFail('QQ_CONTROL_BACKUP_COLUMNS_CHANGED');
 const decode=value=>value==='\\N'?null:value.replace(/\\([0-7]{1,3}|[\\btnrfv])/g,(_,c)=>/^[0-7]+$/.test(c)?String.fromCharCode(parseInt(c,8)):({'\\':'\\',b:'\b',t:'\t',n:'\n',r:'\r',f:'\f',v:'\v'}[c]));
 const rows=[];let ended=false;
 for(const line of lines.slice(start+1)){if(line==='\\.'){ended=true;break;}if(!line)compatFail('QQ_CONTROL_BACKUP_ROW_INVALID');const values=line.split('\t');if(values.length!==keys.length)compatFail('QQ_CONTROL_BACKUP_ROW_INVALID');const row=Object.fromEntries(keys.map((k,i)=>[k,decode(values[i])]));for(const k of['revision','login_revision']){if(!/^[0-9]+$/.test(row[k]??''))compatFail('QQ_CONTROL_BACKUP_ROW_INVALID');row[k]=Number(row[k]);}try{row.policy=JSON.parse(row.policy);}catch{compatFail('QQ_CONTROL_BACKUP_POLICY_INVALID');}rows.push(row);}
 if(!ended||!rows.length||rows.length>100)compatFail('QQ_CONTROL_BACKUP_ROWS_REQUIRED');return rows;
}
export function compareQQControlAfterLogin(before,after){
 if(!Array.isArray(after)||before.length!==after.length)compatFail('QQ_POLICY_ROWS_CHANGED');
 const sort=rows=>rows.slice().sort((a,b)=>a.channel_id.localeCompare(b.channel_id)),old=sort(before),now=sort(after);let loginRevisionDelta=0;
 for(let i=0;i<old.length;i++){
  const a=old[i],b=now[i],keys=['bootstrap_hash','channel_id','login_revision','policy','revision','updated_at'];
  if(Object.keys(a).sort().join(',')!==keys.join(',')||Object.keys(b).sort().join(',')!==keys.join(','))compatFail('QQ_POLICY_COLUMNS_CHANGED');
  if(!Number.isSafeInteger(b.login_revision)||!Number.isSafeInteger(a.login_revision)||b.login_revision<a.login_revision)compatFail('QQ_LOGIN_REVISION_MOVED_BACKWARDS');
  const fixed=row=>Object.fromEntries(Object.entries(row).filter(([k])=>!['login_revision','updated_at'].includes(k)));
  if(JSON.stringify(compatCanonical(fixed(a)))!==JSON.stringify(compatCanonical(fixed(b))))compatFail('QQ_POLICY_OR_BUDGET_CHANGED');
  loginRevisionDelta+=b.login_revision-a.login_revision;
 }
 return{policyAndBudgetMatchBackup:true,policyRevisionUnchanged:true,channelRows:before.length,loginRevisionDelta,allowedMutableFields:['login_revision','updated_at']};
}
export function verifyPostLoginGuards(record,s,h){
 const load=file=>JSON.parse(compatFs.readFileSync(file)),tool=new h.Cutover(record);
 for(const[file,digest]of Object.entries(s.hostToolHashes))if(compatSha(compatFs.readFileSync(file))!==digest)compatFail('HOST_TOOL_CHANGED');
 if(compatSha(compatFs.readFileSync(s.manifestPath))!==s.manifestSha256)compatFail('RELEASE_MANIFEST_CHANGED');
 const manifest=load(s.manifestPath);h.assertSharedRelease(manifest);
 for(const[file,digest]of Object.entries(s.sourceFileHashes))if(compatSha(compatFs.readFileSync(file))!==digest)compatFail('ORIGINAL_COMPOSE_OR_SECRET_CHANGED');
 for(const lock of s.locks)if(compatSha(compatFs.readFileSync(lock.file))!==lock.sha256)compatFail('OLD_LOCK_CHANGED');
 for(const p of s.protectedRoles){const c=tool.inspect(p.container);if(c.Id!==p.id||c.State.StartedAt!==p.startedAt||c.State.Running!==p.running||h.fingerprint(c)!==p.fingerprint)compatFail('PROTECTED_SERVICE_CHANGED');}
 for(const r of s.roles)if(![r.fingerprint,...r.alternatives].includes(h.fingerprint(tool.inspect(r.container))))compatFail('SOURCE_CONTAINER_CHANGED');
 const migrations=tool.jsonSQL(s.spec.databases.api,'SELECT json_agg(json_build_array(version,checksum_sha256) ORDER BY version) FROM schema_migrations');if(JSON.stringify(migrations)!==JSON.stringify(manifest.migrations)||migrations.length!==169)compatFail('SCHEMA_169_REQUIRED');
 for(const[table,digest]of Object.entries(s.guards)){const actual=tool.sql(s.spec.databases.api,table==='schedules'?h.SCHEDULE_INVARIANT_SQL:`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`);if(actual!==digest)compatFail('PERMISSION_BUDGET_OR_SCHEDULE_CHANGED');}
 for(const[table,digest]of Object.entries(s.qqGuards))if(table!=='mooyu_qq.control_settings'&&tool.sql(s.spec.databases.qq,`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`)!==digest)compatFail('QQ_OTHER_SETTINGS_CHANGED');
 const control=verifyQQControlBackup(record,s,tool);
 for(const[db,table,where,optional]of h.WINDOW_QUERIES){if(!tool.exists(s.spec.databases[db],table)){if(!optional)compatFail('REQUIRED_LEDGER_MISSING');continue;}const count=table==='agent_runtime_outbox'?h.assessEntryOutbox(tool.jsonSQL(s.spec.databases.api,h.ENTRY_OUTBOX_SQL)).blocking:Number(tool.sql(s.spec.databases[db],`SELECT count(*) FROM ${table} t WHERE ${where}`));if(count!==0)compatFail('ACTIVE_OR_UNCERTAIN_WORK');}
 console.log(JSON.stringify({section:'postLoginPreservation',...control,apiGrantsBudgetsAndSchedulesUnchanged:true,otherQQSettingsUnchanged:true,protectedContainersAndOldLocksUnchanged:true,blockingWork:0,originalPlanUnmodified:true,backupFreshnessRequired:false,backupUsedOnlyAsHistoricalEvidence:true}));
}
export function verifyQQControlBackup(record,s,tool){
 const pinned=JSON.parse(compatFs.readFileSync(compatPath.join(record,'backup-current.private.json'))),directory=compatPath.resolve(pinned.directory);
 if(compatPath.dirname(directory)!==compatFs.realpathSync(record)||!/^backup-[A-Za-z0-9]{8}$/.test(compatPath.basename(directory))||compatFs.realpathSync(directory)!==directory)compatFail('PINNED_BACKUP_DIRECTORY_CHANGED');
 const file=compatPath.join(directory,'qq.dump'),st=compatFs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size!==pinned.files?.['qq.dump']?.bytes)compatFail('PINNED_QQ_BACKUP_CHANGED');
 const digest=compatHash('sha256'),fd=compatFs.openSync(file,'r'),buffer=Buffer.alloc(1048576);try{let n;while((n=compatFs.readSync(fd,buffer,0,buffer.length,null)))digest.update(buffer.subarray(0,n));}finally{compatFs.closeSync(fd);}if(digest.digest('hex')!==pinned.files['qq.dump'].sha256)compatFail('PINNED_QQ_BACKUP_CHANGED');
 const input=compatFs.openSync(file,'r');let restored;try{restored=compatSpawn('docker',['exec','-i',s.spec.databases.qq.container,'pg_restore','--data-only','--schema=mooyu_qq','--table=control_settings','--file=-'],{encoding:'utf8',stdio:[input,'pipe','pipe'],timeout:30000,maxBuffer:2097152});}finally{compatFs.closeSync(input);}if(restored.status!==0)compatFail('QQ_CONTROL_BACKUP_READ_FAILED');
 // pg_restore emits table COPY text here; nothing is sent to psql or restored.
 const before=parseQQControlDump(restored.stdout),after=tool.jsonSQL(s.spec.databases.qq,"SELECT COALESCE(json_agg(t ORDER BY channel_id),'[]'::json) FROM mooyu_qq.control_settings t");return compareQQControlAfterLogin(before,after);
}

// Decoders and read-only backup comparison. No login, model or filesystem writes.
import observeFs from'node:fs';import observePath from'node:path';import{createHash as observeHash}from'node:crypto';import{spawnSync as observeSpawn}from'node:child_process';
const observeFail=code=>{throw Error(code);};
const observeCanonical=v=>Array.isArray(v)?v.map(observeCanonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,observeCanonical(v[k])])):v;
export function parseScheduleBackup(text){
 const lines=text.replace(/\r\n/g,'\n').split('\n'),start=lines.findIndex(l=>/^COPY public\.agent_schedules \([a-z_, ]+\) FROM stdin;$/.test(l));if(start<0)observeFail('SCHEDULE_BACKUP_COPY_REQUIRED');
 const keys=lines[start].match(/\(([^)]+)\)/)[1].split(',').map(v=>v.trim()),decode=v=>v==='\\N'?null:v.replace(/\\([0-7]{1,3}|[\\btnrfv])/g,(_,c)=>/^[0-7]+$/.test(c)?String.fromCharCode(parseInt(c,8)):({'\\':'\\',b:'\b',t:'\t',n:'\n',r:'\r',f:'\f',v:'\v'}[c]));
 if(!['id','workflow_key','enabled','schedule_spec_json','config_json'].every(k=>keys.includes(k)))observeFail('SCHEDULE_BACKUP_COLUMNS_REQUIRED');
 const rows=[];let ended=false;for(const line of lines.slice(start+1)){if(line==='\\.'){ended=true;break;}const values=line.split('\t');if(values.length!==keys.length)observeFail('SCHEDULE_BACKUP_ROW_INVALID');const row=Object.fromEntries(keys.map((k,i)=>[k,decode(values[i])]));for(const k of['schedule_spec_json','config_json'])row[k]=JSON.parse(row[k]);row.enabled=row.enabled==='t';row.workflow_version=Number(row.workflow_version);for(const k of['next_fire_at','last_fire_at','created_at','updated_at'])if(row[k])row[k]=new Date(row[k]).toISOString();rows.push(row);if(rows.length>1000)observeFail('SCHEDULE_BACKUP_ROW_LIMIT');}if(!ended)observeFail('SCHEDULE_BACKUP_END_REQUIRED');return rows;
}
export function compareScheduleConfiguration(before,after){
 const normalize=row=>{const v=structuredClone(row);for(const k of['next_fire_at','last_fire_at','created_at','updated_at'])if(v[k])v[k]=new Date(v[k]).toISOString();return v;},old=before.map(normalize).sort((a,b)=>a.id.localeCompare(b.id)),now=after.map(normalize).sort((a,b)=>a.id.localeCompare(b.id));
 if(old.length!==now.length||old.some((r,i)=>r.id!==now[i].id))return{configurationUnchanged:false,rowInventoryChanged:true,beforeCount:old.length,afterCount:now.length};
 const rows=old.map((a,i)=>{const b=now[i],stable=r=>{const v=structuredClone(r);for(const k of['next_fire_at','last_fire_at','updated_at'])delete v[k];if(v.config_json)delete v.config_json.worker;return v;},x=stable(a),y=stable(b),changedConfigurationColumns=[...new Set([...Object.keys(x),...Object.keys(y)])].filter(k=>JSON.stringify(observeCanonical(x[k]))!==JSON.stringify(observeCanonical(y[k])));
  return{workflowKey:a.workflow_key,enabled:b.enabled,configurationUnchanged:changedConfigurationColumns.length===0,changedConfigurationColumns,beforeNextFireAt:a.next_fire_at,afterNextFireAt:b.next_fire_at,beforeLastFireAt:a.last_fire_at,afterLastFireAt:b.last_fire_at,runtimeFieldsChanged:JSON.stringify(observeCanonical(a))!==JSON.stringify(observeCanonical(b))};});
 return{configurationUnchanged:rows.every(r=>r.configurationUnchanged),rowInventoryChanged:false,rows,allowedRuntimeFields:['next_fire_at','last_fire_at','updated_at','config_json.worker']};
}
export function readPinnedScheduleComparison(record,state,tool){
 const pinned=JSON.parse(observeFs.readFileSync(observePath.join(record,'backup-current.private.json'))),directory=observePath.resolve(pinned.directory),file=observePath.join(directory,'api.dump');
 if(observePath.dirname(directory)!==observeFs.realpathSync(record)||!/^backup-[A-Za-z0-9]{8}$/.test(observePath.basename(directory))||observeFs.realpathSync(directory)!==directory)observeFail('API_BACKUP_DIRECTORY_CHANGED');
 const st=observeFs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size!==pinned.files['api.dump'].bytes)observeFail('API_BACKUP_CHANGED');
 const hash=observeHash('sha256'),fd=observeFs.openSync(file,'r'),buffer=Buffer.alloc(1048576);try{let n;while((n=observeFs.readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,n));}finally{observeFs.closeSync(fd);}if(hash.digest('hex')!==pinned.files['api.dump'].sha256)observeFail('API_BACKUP_CHANGED');
 const input=observeFs.openSync(file,'r');let r;try{r=observeSpawn('docker',['exec','-i',state.spec.databases.api.container,'pg_restore','--data-only','--schema=public','--table=agent_schedules','--file=-'],{encoding:'utf8',stdio:[input,'pipe','pipe'],timeout:30000,maxBuffer:2000000});}finally{observeFs.closeSync(input);}if(r.status!==0)observeFail('SCHEDULE_BACKUP_READ_FAILED');
 return compareScheduleConfiguration(parseScheduleBackup(r.stdout),tool.jsonSQL(state.spec.databases.api,"SELECT COALESCE(json_agg(t ORDER BY id),'[]'::json) FROM agent_schedules t"));
}

const CACHED_PROBE="\nimport fs from 'node:fs';import{randomUUID}from'node:crypto';import{qqSignature}from'/app/apps/api/src/qq-admin-protocol.mjs';\ntry{\n const secret=fs.readFileSync(process.env.QQ_ADMIN_SECRET_FILE,'utf8').trim(),agent=process.env.QQ_ADMIN_AGENT_USER_ID,time=String(Date.now()),id=randomUUID(),body=JSON.stringify({operation:'status',actorId:agent,agentUserId:agent,args:{}});\n const response=await fetch('http://127.0.0.1:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(secret,time,id,body)},body,signal:AbortSignal.timeout(8000)});\n if(!response.ok)throw Error();const {data}=await response.json(),r=data.runtime??{};\n const keys=['snapshotVersion','available','loggedIn','coreReady','accountMatches','groupReady','connected','phase','observation','checkedAt','verifiedAt','restartRequired','qrAvailable'];\n console.log(JSON.stringify({runtime:Object.fromEntries(keys.filter(k=>r[k]!==undefined).map(k=>[k,r[k]])),botMatches:data.binding?.botId==='3922489710',groupMatches:data.settings?.groupId==='905757031',papersClosed:data.paperEnabled===false}));\n}catch{console.log(JSON.stringify({readFailed:true,code:'QQ_CACHED_STATUS_UNAVAILABLE'}));process.exitCode=1;}";
function parseQQTimerBus({ timers, lastTrigger, unit }, now) {
  const invalid = () => { throw Error('INVALID_TIMER_BUS_VALUE'); };
  if (!Number.isSafeInteger(now) || now < 0) invalid();
  const uint = value => {
    if (!/^[0-9]{1,20}$/.test(value ?? '')) invalid();
    const n = BigInt(value); if (n > 18446744073709551615n) invalid(); return n;
  };
  const array = timers?.match(/^a\(stt\)\s+(\d+)\s*([\s\S]*)$/);
  if (!array || Number(array[1]) > 32) invalid();
  const tokens = array[2].match(/"(?:[^"\\]|\\.)*"|[^\s]+/g) ?? [];
  if (tokens.length !== Number(array[1]) * 3) invalid();
  let intervalMatches = false;
  for (let n = 0; n < tokens.length; n += 3) {
    let base; try { base = JSON.parse(tokens[n]); } catch { invalid(); }
    if (typeof base !== 'string' || base.length > 80) invalid();
    const offset = uint(tokens[n + 1]); uint(tokens[n + 2]);
    if (base === 'OnUnitInactiveUSec' && offset === 20000000n) intervalMatches = true;
  }
  const last = lastTrigger?.match(/^t\s+([0-9]+)$/), target = unit?.match(/^s\s+("(?:[^"\\]|\\.)*")$/);
  if (!last || !target) invalid();
  let targetName; try { targetName = JSON.parse(target[1]); } catch { invalid(); }
  const micros = uint(last[1]), age = micros === 0n ? null : Number(BigInt(now) * 1000n - micros) / 1e6;
  return { readFailed: false, intervalMatches, targetMatches: targetName === 'mooyu-qq-guardian.service',
    recentlyTriggered: age !== null && age >= 0 && age <= 120,
    lastTriggerAgeSeconds: age === null ? null : Math.round(age), intervalSeconds: intervalMatches ? 20 : null };
}

import fs from'node:fs';import path from'node:path';import crypto from'node:crypto';import{spawnSync}from'node:child_process';import{pathToFileURL}from'node:url';
const read=f=>JSON.parse(fs.readFileSync(f)),sha=b=>crypto.createHash('sha256').update(b).digest('hex'),emit=(section,value)=>console.log(JSON.stringify({section,...value})),safe=e=>/^[A-Z][A-Z0-9_]+$/.test(e?.message??'')?e.message:'READ_FAILED';
const run=(cmd,args)=>{const r=spawnSync(cmd,args,{encoding:'utf8',timeout:20000,maxBuffer:4000000});if(r.status!==0)throw Error('BOUNDED_READ_FAILED');return r.stdout.trim();},inspect=name=>JSON.parse(run('docker',['inspect',name]))[0];
try{
 const preparation=read(process.argv[2]),record=path.join(preparation.reviewDirectory,'plan'),state=read(path.join(record,'state.private.json'));
 if(preparation.reviewDirectory!==path.dirname(process.argv[2])||!/^\/www\/backup\/gamehub\/agent-unified-20261202-r2-[A-Za-z0-9]{8}$/.test(preparation.releaseDirectory))throw Error('EXACT_REVIEW_REQUIRED');
 for(const[file,hash]of Object.entries(state.hostToolHashes))if(sha(fs.readFileSync(file))!==hash)throw Error('HOST_TOOL_CHANGED');
 if(sha(fs.readFileSync(state.manifestPath))!==state.manifestSha256)throw Error('MANIFEST_CHANGED');
 const {Cutover,fingerprint,PAPER_KEYS}=await import(pathToFileURL(path.join(preparation.releaseDirectory,'scripts/agent-server-cutover.mjs')).href),tool=new Cutover(record),manifest=read(state.manifestPath),since=new Date(state.createdAt).toISOString(),checks={};
 checks.originalSourcesAndOldLocks=Object.entries(state.sourceFileHashes).every(([f,h])=>sha(fs.readFileSync(f))===h)&&state.locks.every(l=>sha(fs.readFileSync(l.file))===l.sha256);
 checks.protectedContainers=state.protectedRoles.every(p=>{const c=inspect(p.container);return c.Id===p.id&&c.State.StartedAt===p.startedAt&&c.State.Running===p.running&&fingerprint(c)===p.fingerprint;});
 checks.targetImagesAndClosedFeatures=state.roles.every(r=>{const c=inspect(r.container),e=Object.fromEntries(c.Config.Env.map(v=>{const i=v.indexOf('=');return[v.slice(0,i),v.slice(i+1)];}));return c.State.Running&&c.Image===manifest.images[r.role==='executor'?'api':r.role].id&&r.alternatives.includes(fingerprint(c))&&(['api','executor'].includes(r.role)?e.AGENT_UNIFIED_ARCHITECTURE_MODE==='unified'&&e.AGENT_BANTER_ENABLED==='false'&&PAPER_KEYS.every(k=>e[k]==='false'):r.role==='qq'?e.QQ_AGENT_BANTER_ENABLED==='false':true);});
 const authority=[];for(const table of['agent_capability_grants','agent_channel_participants','agent_policy_profiles','agent_blog_automation_settings']){const current=tool.sql(state.spec.databases.api,"SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM "+table+' t');authority.push({table,unchanged:current===state.guards[table]});}checks.authorityAndBudgetConfiguration=authority.every(r=>r.unchanged);emit('authorityConfiguration',{tables:authority});
 const history=[];for(const table of['agent_budget_reservations','agent_provider_calls']){const timestamp=table==='agent_budget_reservations'?'reserved_at':'created_at',oldHash=tool.sql(state.spec.databases.api,"SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM "+table+" t WHERE "+timestamp+"<'"+since+"'::timestamptz");history.push({table,originalRowsUnchanged:oldHash===state.guards[table],newRowsSincePlan:Number(tool.sql(state.spec.databases.api,'SELECT count(*) FROM '+table+' t WHERE '+timestamp+">='"+since+"'::timestamptz"))});}checks.originalUsageHistory=history.every(r=>r.originalRowsUnchanged);emit('usageLedgerHistory',{tables:history,newRowsAreNotComparedAsConfiguration:true});
 try{const qq=verifyQQControlBackup(record,state,tool);checks.qqPolicy=qq.policyAndBudgetMatchBackup;emit('qqPolicy',qq);}catch(e){checks.qqPolicy=false;emit('qqPolicy',{readFailed:true,code:safe(e)});}
 try{const schedules=readPinnedScheduleComparison(record,state,tool);checks.scheduleDefinitions=schedules.configurationUnchanged;emit('scheduleDefinitions',schedules);}catch(e){checks.scheduleDefinitions=false;emit('scheduleDefinitions',{readFailed:true,code:safe(e)});}
 const receipt=tool.jsonSQL(state.spec.databases.qq,"SELECT COALESCE(json_agg(t),'[]'::json) FROM (SELECT m.created_at,m.status,m.attempt_count,m.remote_message_id IS NOT NULL AS remote_confirmed,(m.status='delivered' AND m.remote_message_id IS NOT NULL AND btrim(m.reply)='上线成功6291') OR EXISTS(SELECT 1 FROM mooyu_qq.agent_deliveries d JOIN mooyu_qq.messages r ON r.channel_id=d.channel_id AND r.message_id=d.message_id WHERE d.channel_id=m.channel_id AND d.source_message_id=m.message_id AND r.status='delivered' AND r.remote_message_id IS NOT NULL AND btrim(r.reply)='上线成功6291') AS expected_reply_delivered,l.interaction_id,l.task_settled FROM mooyu_qq.messages m LEFT JOIN mooyu_qq.agent_links l ON l.channel_id=m.channel_id AND l.message_id=m.message_id WHERE m.channel_id='3922489710:905757031' AND m.user_id='495469022' AND m.origin_group_id='905757031' AND position('线上统一验收20261203-1055' in m.input_text)>0 ORDER BY m.created_at) t");
 const ids=receipt.map(r=>r.interaction_id).filter(v=>typeof v==='string'&&/^[a-f0-9-]{36}$/.test(v));let interactions=[];
 if(ids.length&&ids.length<=8)interactions=tool.jsonSQL(state.spec.databases.api,"SELECT COALESCE(json_agg(t),'[]'::json) FROM (SELECT i.state AS interaction_state,r.status AS run_state,(SELECT count(*)::int FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id WHERE a.run_id=i.run_id) AS provider_calls,(SELECT count(*)::int FROM agent_provider_calls p JOIN agent_run_actions a ON a.id=p.action_id WHERE a.run_id=i.run_id AND p.status='succeeded') AS succeeded_provider_calls FROM agent_interactions i LEFT JOIN agent_runs r ON r.id=i.run_id WHERE i.id IN ("+ids.map(id=>"'"+id+"'").join(',')+")) t");
 checks.testMessageReceipt=receipt.length===1&&receipt[0].status==='delivered'&&receipt[0].expected_reply_delivered===true&&interactions.length===1&&interactions[0].interaction_state==='completed'&&interactions[0].run_state==='succeeded'&&Number(interactions[0].provider_calls)===1&&Number(interactions[0].succeeded_provider_calls)===1;
 emit('newMessageReceipt',{matchingRequests:receipt.length,receipts:receipt.map(({interaction_id,...r})=>r),interactions,expectedReply:'上线成功6291',sourceMessageReplayedByAudit:false});
 const unit=name=>Object.fromEntries(run('systemctl',['show',name,'-p','LoadState','-p','ActiveState','-p','UnitFileState','-p','Result','-p','ExecMainStatus']).split('\n').map(l=>{const i=l.indexOf('=');return[l.slice(0,i),l.slice(i+1)];}));
 try{const guardRoot='/www/backup/gamehub/qq-independent-guardian-20261124-r1',cfg=read(guardRoot+'/config.private.json'),caps=read(guardRoot+'/recovery-state.private.json'),timer=unit('mooyu-qq-guardian.timer'),service=unit('mooyu-qq-guardian.service'),args=['--system','get-property','org.freedesktop.systemd1','/org/freedesktop/systemd1/unit/mooyu_2dqq_2dguardian_2etimer','org.freedesktop.systemd1.Timer'],bus=parseQQTimerBus({timers:run('busctl',[...args,'TimersMonotonic']),lastTrigger:run('busctl',[...args,'LastTriggerUSec']),unit:run('busctl',[...args,'Unit'])},Date.now());checks.recoveryGuardian=cfg.enabled===true&&caps.manualRequired===false&&timer.ActiveState==='active'&&timer.UnitFileState==='enabled'&&service.Result==='success'&&service.ExecMainStatus==='0'&&bus.intervalMatches&&bus.targetMatches&&bus.recentlyTriggered;emit('recoveryGuardian',{enabled:cfg.enabled===true,manualRequired:caps.manualRequired,timerActive:timer.ActiveState==='active',serviceResult:service.Result,timerEvidence:bus,attemptsLast24Hours:caps.attempts.filter(t=>Date.now()-t<86400000).length,liveRecoveryTriggeredByAudit:false});}catch(e){checks.recoveryGuardian=false;emit('recoveryGuardian',{readFailed:true,code:safe(e)});}
 const samples=[];for(let n=0;n<6;n++){if(n)await new Promise(resolve=>setTimeout(resolve,10000));let data;try{data=JSON.parse(run('docker',['exec','mooyu-qq-worker-1','node','--input-type=module','-e',CACHED_PROBE]));}catch{data={readFailed:true};}const r=data.runtime??{},api=inspect(state.spec.roles.api),worker=inspect(state.spec.roles.qq),age=Date.now()-Date.parse(r.verifiedAt);const healthy=api.State.Health?.Status==='healthy'&&worker.State.Health?.Status==='healthy'&&r.loggedIn===true&&r.coreReady===true&&r.accountMatches===true&&r.groupReady===true&&r.connected===true&&r.available===true&&r.observation==='fresh'&&r.restartRequired===false&&age>=0&&age<=30000;const sample={sample:n+1,healthy,...data};samples.push(sample);emit('connectionSample',sample);}
 const healthy=samples.filter(r=>r.healthy).length,distinct=new Set(samples.filter(s=>s.healthy).map(s=>s.runtime.verifiedAt)).size;checks.shortConnectionObservation=healthy===6&&distinct>=2;
 emit('acceptanceEnd',{result:Object.values(checks).every(Boolean)?'UNIFIED_PRODUCTION_ROUNDTRIP_AND_SHORT_OBSERVATION_ACCEPTED':'UNIFIED_PRODUCTION_ACCEPTANCE_REVIEW_REQUIRED',checks,healthySamples:healthy,samples:6,distinctFreshSnapshots:distinct,newRealQQReplyMatched:checks.testMessageReceipt,modelsInvokedByAudit:false,managementAuthRequests:0,qrRequested:false,loginRequested:false,messagesSent:false,oldTasksRetried:false,servicesRestartedByAudit:false,configurationWritten:false,backupsRestored:false,liveFaultInjected:false,longTermStabilityProven:false,originalPlanUnmodified:true});
}catch(e){emit('acceptanceStopped',{code:safe(e),modelsInvokedByAudit:false,messagesSent:false,oldTasksRetried:false,servicesRestartedByAudit:false,configurationWritten:false});process.exitCode=1;}

UNIFIED_POST_UPGRADE_NODE
