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
