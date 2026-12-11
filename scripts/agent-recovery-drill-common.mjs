// Companion tools only. Never edits an existing release, plan, lock or service.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {completedWorkQueryWindowSQL,WORK_QUERY_POLICY} from './agent-recovery-terminal-work-policy.mjs';
import {fingerprint} from './agent-public-historical-compose-context-contracts.mjs';
import {PAPER_KEYS} from './agent-public-historical-shared-entry-contracts.mjs';
import {WINDOW_QUERIES} from './agent-public-historical-readonly-window-contracts.mjs';
import {ENTRY_OUTBOX_SQL,assessEntryOutbox} from './agent-production-entry-window.mjs';

export const fail = code => { throw Error(code); };
export const sha = value => crypto.createHash('sha256').update(value).digest('hex');
export function fileHash(file) {
  const h=crypto.createHash('sha256'), fd=fs.openSync(file,'r'), b=Buffer.alloc(1048576);
  try { let n; while((n=fs.readSync(fd,b,0,b.length,null))) h.update(b.subarray(0,n)); }
  finally { fs.closeSync(fd); } return h.digest('hex');
}
export function run(command,args,options={}) {
  const r=spawnSync(command,args,{encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:4*1024*1024,...options});
  if(r.status!==0||r.error) throw Object.assign(Error('DRILL_COMMAND_FAILED'),{operationFailure:{program:command==='docker'?args[0]:'external',exitCode:r.status,signal:r.signal??null,code:r.error?.code??null,stderrSha256:sha(r.stderr??'')}}); return r.stdout?.trim()??'';
}
export const docker=(args,options)=>run('docker',args,options);
export const inspect=name=>JSON.parse(docker(['inspect',name]))[0];
export const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));
export const env=c=>Object.fromEntries((c.Config.Env??[]).map(v=>{const i=v.indexOf('=');return[v.slice(0,i),v.slice(i+1)];}));
export function writeNew(file,value) { fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600}); }
export function privateFile(file) {
  const s=fs.lstatSync(file);
  if(!s.isFile()||s.isSymbolicLink()||s.uid!==0||(s.mode&0o077)) fail('ROOT_PRIVATE_FILE_REQUIRED');
  return file;
}
export function identity(c) {
  return sha(JSON.stringify({id:c.Id,image:c.Image,started:c.State.StartedAt,running:c.State.Running,
    restarts:c.RestartCount,config:c.Config,host:c.HostConfig,mounts:c.Mounts,
    networks:c.NetworkSettings.Networks}));
}
export function sql(db,statement) {
  if(!/^SELECT\b/i.test(statement)||/;|\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|GRANT|REVOKE|COPY|CALL)\b/i.test(statement)) fail('SELECT_ONLY_REQUIRED');
  return docker(['exec','-e','PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=10000 -c lock_timeout=1000',
    db.container,'psql','-X','-A','-t','-v','ON_ERROR_STOP=1','-U',db.user,'-d',db.database,'-c',statement]);
}
export const sqlJSON=(db,statement)=>JSON.parse(sql(db,statement));
export function dbIdentifier(v) { if(!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(v??'')) fail('DATABASE_IDENTIFIER_INVALID'); return '"'+v+'"'; }
export const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const PROBE=String.raw`
import fs from 'node:fs';import {randomUUID} from 'node:crypto';
import {qqSignature} from '/app/apps/api/src/qq-admin-protocol.mjs';
const secret=fs.readFileSync(process.env.QQ_ADMIN_SECRET_FILE,'utf8').trim(),agent=process.env.QQ_ADMIN_AGENT_USER_ID;
const time=String(Date.now()),id=randomUUID(),body=JSON.stringify({operation:'status',actorId:agent,agentUserId:agent,args:{}});
const r=await fetch('http://127.0.0.1:6780/control',{method:'POST',headers:{'content-type':'application/json','x-qq-time':time,'x-qq-request':id,'x-qq-signature':qqSignature(secret,time,id,body)},body,signal:AbortSignal.timeout(8000)});
if(!r.ok)throw Error('STATUS_UNAVAILABLE');const {data}=await r.json();
console.log(JSON.stringify({runtime:data.runtime,binding:data.binding,groupId:data.settings.groupId,paperEnabled:data.paperEnabled}));`;
export const sample=()=>JSON.parse(docker(['exec','mooyu-qq-worker-1','node','--input-type=module','-e',PROBE]));
export function healthy(s,now=Date.now()) {
  const r=s?.runtime??{},age=now-Date.parse(r.verifiedAt);
  return s?.binding?.botId==='3922489710'&&s.groupId==='905757031'&&s.paperEnabled===false&&r.snapshotVersion===2&&r.available===true&&r.loggedIn===true&&r.coreReady===true&&r.accountMatches===true&&r.groupReady===true&&r.connected===true&&r.observation==='fresh'&&r.restartRequired===false&&age>=0&&age<=30000;
}
// Compare definitions, not append-only usage or normal next/last-fire bookkeeping.
export function configuration(db) {
  const values={};
  for(const t of ['agent_capability_grants','agent_channel_participants','agent_policy_profiles','agent_blog_automation_settings'])
    values[t]=sql(db.api,`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${t} t`);
  values.schedules=sql(db.api,"SELECT md5(COALESCE(jsonb_agg((to_jsonb(t)-'updated_at'-'next_fire_at'-'last_fire_at')||jsonb_build_object('config_json',t.config_json-'worker') ORDER BY id)::text,'')) FROM agent_schedules t");
  values.qq=sql(db.qq,"SELECT md5(COALESCE(jsonb_agg(to_jsonb(t)-'updated_at'-'login_revision' ORDER BY channel_id)::text,'')) FROM mooyu_qq.control_settings t");
  return values;
}
export async function context(reportFile,{completedReadOnlyWork=false}={}) {
  if(process.platform!=='linux'||process.getuid()!==0) fail('LINUX_ROOT_HOST_REQUIRED');
  if(!/^\/www\/backup\/gamehub\/agent-unified-review-20261202-[A-Za-z0-9]{6,12}\/preparation-report\.json$/.test(reportFile??'')) fail('EXACT_PREPARATION_REPORT_REQUIRED');
  privateFile(reportFile); const p=json(reportFile), record=path.join(p.reviewDirectory,'plan');
  if(path.dirname(reportFile)!==p.reviewDirectory||!/^\/www\/backup\/gamehub\/agent-unified-20261202-r2-[A-Za-z0-9]{8}$/.test(p.releaseDirectory)) fail('REVIEW_PATH_INVALID');
  const s=json(privateFile(path.join(record,'state.private.json')));
  if(fileHash(process.execPath)!==p.nodeSha256||fileHash(s.manifestPath)!==s.manifestSha256) fail('PINNED_TOOL_CHANGED');
  for(const [f,h] of Object.entries({...s.hostToolHashes,...s.sourceFileHashes})) if(fileHash(f)!==h) fail('ORIGINAL_SOURCE_CHANGED');
  for(const l of s.locks) if(fileHash(l.file)!==l.sha256) fail('OLD_LOCK_CHANGED');
  // Retain every recorded old-tool hash above, but never execute code from a
  // historical release directory. Local reviewed contracts preserve the old
  // fingerprint and outbox rules; the window excludes the closed paper domain.
  const manifest=json(s.manifestPath), db=s.spec.databases;
  if(db.api.container!=='gamehub-production-postgres-1'||db.qq.container!=='mooyu-qq-postgres-1'||db.api.database!=='gamehub'||db.qq.database!=='mooyu_qq_local_server') fail('SOURCE_DATABASE_MISMATCH');
  for(const d of Object.values(db)) { dbIdentifier(d.user); dbIdentifier(d.database); }
  const names=new Set([...s.roles.map(r=>r.container),...s.protectedRoles.map(r=>r.container),
    'mooyu-qq-napcat-1',db.api.container,db.qq.container]);
  const containers=[...names].sort().map(n=>{const c=inspect(n);return {name:n,hash:identity(c)};});
  for(const r of s.roles) {
    const c=inspect(r.container),e=env(c);
    if(!c.State.Running||c.Image!==manifest.images[r.role==='executor'?'api':r.role].id||!r.alternatives.includes(fingerprint(c))) fail('CURRENT_RELEASE_IDENTITY_MISMATCH');
    if(['api','executor'].includes(r.role)&&(!PAPER_KEYS.every(k=>e[k]==='false')||e.AGENT_BANTER_ENABLED!=='false')) fail('CLOSED_FEATURE_FLAGS_REQUIRED');
    if(r.role==='qq'&&e.QQ_AGENT_BANTER_ENABLED!=='false') fail('BANTER_MUST_REMAIN_CLOSED');
  }
  for(const r of s.protectedRoles) { const c=inspect(r.container);if(c.Id!==r.id||c.State.StartedAt!==r.startedAt||c.State.Running!==r.running||fingerprint(c)!==r.fingerprint) fail('PROTECTED_CONTAINER_CHANGED'); }
  const config=configuration(db);
  const assertPreserved=()=>{
    for(const c of containers) if(identity(inspect(c.name))!==c.hash) fail('PRODUCTION_CONTAINER_CHANGED');
    for(const l of s.locks) if(fileHash(l.file)!==l.sha256) fail('OLD_LOCK_CHANGED');
    if(JSON.stringify(configuration(db))!==JSON.stringify(config)) fail('AUTHORITY_OR_DEFINITION_CHANGED');
  };
  const assertIdle=()=>{
    for(const [role,table,where,optional] of WINDOW_QUERIES) {
      const exists=sql(db[role],"SELECT to_regclass('"+table+"') IS NOT NULL")==='t';
      if(!exists) { if(optional) continue; fail('REQUIRED_LEDGER_MISSING'); }
      let n;
      if(table==='agent_runtime_outbox') {
        const proof=sqlJSON(db.api,completedReadOnlyWork?completedWorkQueryWindowSQL(ENTRY_OUTBOX_SQL):ENTRY_OUTBOX_SQL);
        n=assessEntryOutbox(proof).blocking;
        if(completedReadOnlyWork)console.log(JSON.stringify({section:'qqDrillOutboxProof',policy:WORK_QUERY_POLICY,...proof,blocking:n,eventsModified:false}));
      } else n=Number(sql(db[role],`SELECT count(*) FROM ${table} t WHERE ${where}`));
      if(n!==0) fail('ACTIVE_OR_UNCERTAIN_WORK_NO_RETRY');
    }
    const upcoming=Number(sql(db.api,"SELECT count(*) FROM agent_schedules WHERE enabled AND next_fire_at <= now()+interval '3 minutes'"));
    if(upcoming!==0) fail('SCHEDULE_WINDOW_TOO_CLOSE');
  };
  return {p,s,record,db,containers,config,assertPreserved,assertIdle};
}
export function newRecord(prefix) {
  const root='/www/backup/gamehub';
  if(!/^agent-(?:qq-transport-drill|database-restore-drill)-20261203-$/.test(prefix)) fail('DRILL_PREFIX_INVALID');
  const dir=fs.mkdtempSync(path.join(root,prefix));fs.chmodSync(dir,0o700);return dir;
}
export function safeError(e) { return /^[A-Z][A-Z0-9_]{1,99}$/.test(e?.message??'')?e.message:'DRILL_STOPPED_REVIEW_REQUIRED'; }
