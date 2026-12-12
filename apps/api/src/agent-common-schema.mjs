// Explicit, unwired schema component. It never opens a DB from environment,
// retries uncertain work, or treats a legacy checksum list as schema readiness.
import fs from 'node:fs/promises';import path from 'node:path';import {createHash,randomUUID} from 'node:crypto';
import {sqlComparisonTokens} from '../../../scripts/agent-restore-check-normalization.mjs';
export const COMMON_SCHEMA_MANIFEST_SHA256='88d1ba63a893a7349de648938ed054638c13028adcb2c280a5939f3cde2af1f3';
const stream='agent-common-v1',sha=x=>createHash('sha256').update(x).digest('hex');
const fail=code=>{throw Object.assign(Error(code),{code});};
const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x);}return x;};

export function parseCommonSql(sql){
 const tokens=sqlComparisonTokens(sql).filter(t=>t.kind!=='comment');if(tokens.some(t=>t.kind==='meta'))fail('COMMON_SQL_META_DENIED');
 const statements=[];let current=[];
 for(const t of tokens){if(t.kind==='symbol'&&t.raw===';'){if(current.length)statements.push({tokens:current,start:current[0].start,end:t.end});current=[];}else current.push(t);}
 if(current.length)fail('COMMON_SQL_TERMINATOR_REQUIRED');
 const word=t=>t.kind==='word'?t.raw.toUpperCase():t.raw;
 if(statements[0]?.tokens.map(word).join(' ')!=='BEGIN'||statements.at(-1)?.tokens.map(word).join(' ')!=='COMMIT')fail('COMMON_SQL_WRAPPER_REQUIRED');
 const tables=[],functions=[];
 for(const s of statements.slice(1,-1)){
  const w=s.tokens.map(word);if(['BEGIN','COMMIT','ROLLBACK','END','SAVEPOINT','RELEASE','PREPARE','START'].includes(w[0]))fail('COMMON_SQL_TRANSACTION_CONTROL');
  let i=w[0]==='CREATE'?1:-1;if(w.slice(i,i+2).join(' ')==='OR REPLACE')i+=2;
  if(w[i]==='FUNCTION'){let name=s.tokens[i+1]?.raw;if(w[i+2]==='.'){if(name!=='public')fail('COMMON_SQL_NONPUBLIC_FUNCTION');name=s.tokens[i+3]?.raw;}if(!/^[a-z_][a-z0-9_]*$/.test(name??''))fail('COMMON_SQL_FUNCTION_NAME');functions.push(name);continue;}
  if(w[i]==='UNLOGGED')i++;if(w[i]!=='TABLE')continue;i++;
  if(w.slice(i,i+3).join(' ')==='IF NOT EXISTS')i+=3;
  let name=s.tokens[i]?.raw;if(w[i+1]==='.'){
   if(name!=='public')fail('COMMON_SQL_NONPUBLIC_TABLE');name=s.tokens[i+2]?.raw;
  }
  if(!/^[a-z_][a-z0-9_]*$/.test(name??''))fail('COMMON_SQL_TABLE_NAME');tables.push(name);
 }
 return{body:sql.slice(statements[0].end,statements.at(-1).start),tables,functions};
}
export async function loadCommonSchemaBundle(root){
 root=await fs.realpath(root);const read=async relative=>{
  if(!/^apps\/api\/(?:common-schema\/manifest\.json|common-schema\/units\/common-\d{4}-[a-z0-9-]+\.sql|migrations\/\d{4}_[a-z0-9_]+\.sql)$/.test(relative))fail('COMMON_PAYLOAD_PATH_INVALID');
  const resolved=await fs.realpath(path.join(root,relative));if(!resolved.startsWith(root+path.sep)||(await fs.lstat(path.join(root,relative))).isSymbolicLink())fail('COMMON_PAYLOAD_PATH_ESCAPE');
  return(await fs.readFile(resolved,'utf8')).replace(/\r\n?/g,'\n');
 };
 const text=await read('apps/api/common-schema/manifest.json');if(sha(text)!==COMMON_SCHEMA_MANIFEST_SHA256)fail('COMMON_MANIFEST_CHANGED');const m=JSON.parse(text);
 const prepare=async(item,digest)=>{const sql=await read(item.path);if(sha(sql)!==digest)fail('COMMON_PAYLOAD_CHANGED');return{...item,...parseCommonSql(sql)};};
 const base=[];for(const item of m.baseMigrations)base.push(await prepare(item,item.checksum_sha256));
 const units=[];for(const item of m.units)units.push(await prepare(item,item.payloadSha256));
 return freeze({manifest:m,manifestSha256:sha(text),base,units});
}
function classify(rows,m){
 if(![0,69,169].includes(rows.length))fail('COMMON_LEGACY_PROFILE_UNSUPPORTED');
 const expected=rows.length===169?m.legacy169:rows.length===69?m.baseMigrations:[];
 for(let i=0;i<rows.length;i++)if(rows[i].version!==expected[i].version||rows[i].checksum_sha256!==expected[i].checksum_sha256)fail('COMMON_LEGACY_CHECKSUM_MISMATCH');
 return rows.length===0?'empty':rows.length===69?'main69':'legacy169';
}
const columns={schema_stream_executions:[['stream_id','text'],['unit_id','text'],['ordinal','integer'],['source_version','text'],['payload_sha256','text'],['manifest_sha256','text'],['batch_id','uuid'],['applied_at','timestamp with time zone']],schema_stream_observations:[['id','uuid'],['stream_id','text'],['source_snapshot_sha256','text'],['contract_sha256','text'],['collector_version','text'],['checked_at','timestamp with time zone']]};
const receiptBody="BEGIN RAISE EXCEPTION 'Schema stream receipts are immutable'; END;";
const ledgerDDL=`CREATE TABLE schema_stream_executions (
 stream_id text NOT NULL,unit_id text NOT NULL,ordinal integer NOT NULL,source_version text NOT NULL,
 payload_sha256 text NOT NULL,manifest_sha256 text NOT NULL,batch_id uuid NOT NULL,applied_at timestamptz NOT NULL,
 CONSTRAINT schema_stream_executions_pk PRIMARY KEY(stream_id,unit_id),CONSTRAINT schema_stream_executions_ordinal UNIQUE(stream_id,ordinal));
 CREATE TABLE schema_stream_observations(id uuid NOT NULL,stream_id text NOT NULL,source_snapshot_sha256 text NOT NULL,contract_sha256 text NOT NULL,collector_version text NOT NULL,checked_at timestamptz NOT NULL,CONSTRAINT schema_stream_observations_pk PRIMARY KEY(id));
 CREATE FUNCTION schema_stream_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$${receiptBody}$$;
 REVOKE ALL ON schema_stream_executions,schema_stream_observations FROM PUBLIC;
 REVOKE ALL ON FUNCTION schema_stream_reject_mutation() FROM PUBLIC;
 ${Object.keys(columns).map(t=>`CREATE TRIGGER ${t}_no_mutate BEFORE UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION schema_stream_reject_mutation();CREATE TRIGGER ${t}_no_truncate BEFORE TRUNCATE ON ${t} FOR EACH STATEMENT EXECUTE FUNCTION schema_stream_reject_mutation();`).join('\n')}`;
async function legacyRows(c){
 const relation=(await c.query("SELECT c.relkind,c.relpersistence,c.relrowsecurity,c.relhasrules,c.relispartition,EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhparent=c.oid OR i.inhrelid=c.oid) AS inherited FROM pg_class c WHERE c.oid=to_regclass('public.schema_migrations')")).rows[0];
 if(!relation)return[];
 if(relation.relkind!=='r'||relation.relpersistence!=='p'||relation.relrowsecurity||relation.relhasrules||relation.relispartition||relation.inherited)fail('COMMON_LEGACY_LEDGER_OBJECT_INVALID');
 return(await c.query('SELECT version,checksum_sha256 FROM public.schema_migrations ORDER BY version')).rows;
}
async function ledgerState(c){
 const row=(await c.query("SELECT to_regclass('public.schema_stream_executions') IS NOT NULL AS executions,to_regclass('public.schema_stream_observations') IS NOT NULL AS observations,to_regprocedure('public.schema_stream_reject_mutation()') IS NOT NULL AS guard")).rows[0];
 const n=Object.values(row).filter(Boolean).length;if(n&&n!==3)fail('COMMON_LEDGER_OBJECT_COLLISION');return n===3;
}
async function assertLedger(c){
 const names=Object.keys(columns),rels=(await c.query(`SELECT c.relname,c.relkind,c.relpersistence,c.relrowsecurity,c.relhasrules,c.relispartition,EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhparent=c.oid OR i.inhrelid=c.oid) AS inherited,c.relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AS owned,
  NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE a.grantee<>c.relowner) AS private
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname`,[names])).rows;
 if(rels.length!==2||rels.some(r=>r.relkind!=='r'||r.relpersistence!=='p'||r.relrowsecurity||r.relhasrules||r.relispartition||r.inherited||!r.owned||!r.private))fail('COMMON_LEDGER_SCHEMA_CHANGED');
 for(const name of names){const actual=(await c.query(`SELECT a.attname,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,a.attidentity,a.attgenerated,d.oid IS NOT NULL AS has_default FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=to_regclass($1) AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`,['public.'+name])).rows;
  if(JSON.stringify(actual.map(r=>[r.attname,r.type]))!==JSON.stringify(columns[name])||actual.some(r=>!r.attnotnull||r.attidentity||r.attgenerated||r.has_default))fail('COMMON_LEDGER_SCHEMA_CHANGED');}
 const constraints=(await c.query(`SELECT c.conname,pg_get_constraintdef(c.oid,false) AS definition,c.convalidated,c.condeferrable,c.condeferred FROM pg_constraint c WHERE c.conrelid=ANY(ARRAY[to_regclass('public.schema_stream_executions'),to_regclass('public.schema_stream_observations')]) ORDER BY c.conname`)).rows;
 const wanted=[['schema_stream_executions_ordinal','UNIQUE (stream_id, ordinal)'],['schema_stream_executions_pk','PRIMARY KEY (stream_id, unit_id)'],['schema_stream_observations_pk','PRIMARY KEY (id)']];
 if(JSON.stringify(constraints.map(r=>[r.conname,r.definition]))!==JSON.stringify(wanted)||constraints.some(r=>!r.convalidated||r.condeferrable||r.condeferred))fail('COMMON_LEDGER_SCHEMA_CHANGED');
 const fn=(await c.query(`SELECT p.oid,p.prosrc,l.lanname,p.prosecdef,p.proleakproof,p.provolatile,p.proparallel,p.proconfig,p.prorettype='trigger'::regtype AS returns_trigger,p.proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AS owned,NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner) AS private FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang WHERE p.oid=to_regprocedure('public.schema_stream_reject_mutation()')`)).rows[0];
 if(!fn||fn.prosrc!==receiptBody||fn.lanname!=='plpgsql'||fn.prosecdef||fn.proleakproof||fn.provolatile!=='v'||fn.proparallel!=='u'||fn.proconfig||!fn.returns_trigger||!fn.owned||!fn.private)fail('COMMON_LEDGER_GUARD_CHANGED');
 const triggers=(await c.query(`SELECT c.relname,t.tgname,t.tgtype,t.tgenabled,t.tgfoid,t.tgnargs,t.tgqual IS NOT NULL AS has_when,encode(t.tgargs,'hex') AS args FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE t.tgrelid=ANY(ARRAY[to_regclass('public.schema_stream_executions'),to_regclass('public.schema_stream_observations')]) AND NOT t.tgisinternal ORDER BY c.relname,t.tgname`)).rows;
 const expected=names.flatMap(n=>[[n,n+'_no_mutate',27],[n,n+'_no_truncate',34]]);
 if(JSON.stringify(triggers.map(t=>[t.relname,t.tgname,t.tgtype]))!==JSON.stringify(expected)||triggers.some(t=>t.tgenabled!=='O'||t.tgfoid!==fn.oid||t.tgnargs||t.has_when||t.args))fail('COMMON_LEDGER_GUARD_CHANGED');
}
async function receipts(c,bundle){
 if(!await ledgerState(c))return null;await assertLedger(c);
 const rows=(await c.query('SELECT * FROM public.schema_stream_executions ORDER BY stream_id,ordinal')).rows;
 if(rows.length!==0&&rows.length!==bundle.units.length)fail('COMMON_EXECUTION_PREFIX_UNSUPPORTED');
 const batches=new Set();for(const [i,r]of rows.entries()){const u=bundle.units[i];if(r.stream_id!==stream||r.unit_id!==u.unitId||r.ordinal!==i+1||r.source_version!==u.sourceVersion||r.payload_sha256!==u.payloadSha256||r.manifest_sha256!==bundle.manifestSha256||!Number.isFinite(new Date(r.applied_at).getTime()))fail('COMMON_EXECUTION_RECEIPT_CHANGED');batches.add(r.batch_id);}
 if(rows.length&&batches.size!==1)fail('COMMON_EXECUTION_RECEIPT_CHANGED');
 if((await c.query('SELECT count(*)::int AS n FROM public.schema_stream_observations')).rows[0].n!==0)fail('COMMON_OBSERVATION_NOT_IMPLEMENTED');return rows;
}
async function locked(pool,readOnly,action){
 const c=await pool.connect();let lock=false,transaction=false,committing=false,acquiring=false,destroy=false,primaryError=null;
 const acquire=readOnly?"SELECT pg_try_advisory_lock_shared(hashtext('gamehub-schema-migrations')) AS locked":"SELECT pg_try_advisory_lock(hashtext('gamehub-schema-migrations')) AS locked";
 const unlock=readOnly?"SELECT pg_advisory_unlock_shared(hashtext('gamehub-schema-migrations')) AS released":"SELECT pg_advisory_unlock(hashtext('gamehub-schema-migrations')) AS released";
 try{
  acquiring=true;const acquired=(await c.query(acquire)).rows[0]?.locked;acquiring=false;
  if(typeof acquired!=='boolean'){destroy=true;fail('COMMON_MIGRATION_LOCK_PROOF_INVALID');}lock=acquired;if(!lock)fail('COMMON_MIGRATION_BUSY');
  await c.query(readOnly?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN');transaction=true;await c.query("SET LOCAL lock_timeout='5s'");
  const result=await action(c);committing=true;await c.query('COMMIT');transaction=false;return result;
 }catch(e){primaryError=e;if(acquiring)destroy=true;if(transaction)try{await c.query('ROLLBACK');}catch{destroy=true;}if(committing){destroy=true;throw Object.assign(Error('COMMON_COMMIT_UNCERTAIN'),{code:'COMMON_COMMIT_UNCERTAIN',cause:e});}throw e;
 }finally{try{if(lock){try{if((await c.query(unlock)).rows[0]?.released!==true)fail('COMMON_LOCK_RELEASE_UNCERTAIN');}catch(e){destroy=true;if(!primaryError)throw Object.assign(Error('COMMON_LOCK_RELEASE_UNCERTAIN'),{code:'COMMON_LOCK_RELEASE_UNCERTAIN',cause:e});}}}finally{c.release(destroy);}}
}
export async function inspectCommonSchema({pool,root}){
 const bundle=await loadCommonSchemaBundle(root);return locked(pool,true,async c=>{
  const rows=await legacyRows(c),profile=classify(rows,bundle.manifest);let history=null;
  if(profile==='legacy169'){if(await ledgerState(c))fail('COMMON_MIXED_LEGACY_STREAM_UNSUPPORTED');}else history=await receipts(c,bundle);
  return freeze({profile,legacyRowsVerified:rows.length,executionReceipts:history?.length??0,executionHistoryComplete:history?.length===90,commonContractVerified:false,adoptionImplemented:false,readyToMerge:false,readyToDeploy:false,ddlExecuted:false});
 });
}
export async function applyCommonSchemaTransaction(c,bundle){
  const before=await legacyRows(c),profile=classify(before,bundle.manifest);
  if(profile==='legacy169')fail('COMMON_LEGACY_OBSERVATION_REQUIRED');
  const recorded=await receipts(c,bundle);
  if(recorded?.length){for(const table of new Set(bundle.units.flatMap(u=>u.tables)))if(!(await c.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+table])).rows[0].present)fail('COMMON_REQUIRED_OBJECT_MISSING');return{profile,applied:[],executionHistoryComplete:true,commonContractVerified:false,readyToDeploy:false};}
  if(profile==='empty'&&(await c.query("SELECT count(*)::int n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S')")).rows[0].n)fail('COMMON_EMPTY_SCHEMA_NOT_EMPTY');
  for(const table of new Set(bundle.units.flatMap(u=>u.tables)))if((await c.query('SELECT to_regclass($1) IS NOT NULL AS present',['public.'+table])).rows[0].present)fail('COMMON_NEW_OBJECT_COLLISION');
  const baseFunctions=new Set(bundle.base.flatMap(u=>u.functions)),newFunctions=[...new Set(bundle.units.flatMap(u=>u.functions))].filter(n=>!baseFunctions.has(n));
  if((await c.query("SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY($1::text[]) LIMIT 1",[newFunctions])).rows.length)fail('COMMON_NEW_FUNCTION_COLLISION');
  if(profile==='empty')for(const m of bundle.base){await c.query(m.body);await c.query('INSERT INTO public.schema_migrations(version,checksum_sha256) VALUES($1,$2)',[m.version,m.checksum_sha256]);}
  if(!recorded)await c.query(ledgerDDL);await assertLedger(c);
  const batch=randomUUID(),applied=[];
  for(const [i,u]of bundle.units.entries()){
   await c.query(u.body);
   await c.query('INSERT INTO public.schema_stream_executions(stream_id,unit_id,ordinal,source_version,payload_sha256,manifest_sha256,batch_id,applied_at)VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp())',[stream,u.unitId,i+1,u.sourceVersion,u.payloadSha256,bundle.manifestSha256,batch]);applied.push(u.unitId);
  }
  const completed=await receipts(c,bundle);if(completed?.length!==bundle.units.length)fail('COMMON_EXECUTION_RECEIPT_MISSING');const after=await legacyRows(c);if(JSON.stringify(after)!==JSON.stringify(profile==='empty'?bundle.manifest.baseMigrations.map(({version,checksum_sha256})=>({version,checksum_sha256})):before))fail('COMMON_LEGACY_HISTORY_CHANGED');
  return{profile,baseApplied:profile==='empty'?69:0,applied,executionHistoryComplete:true,commonContractVerified:false,readyToDeploy:false};
}
export async function applyCommonSchema({pool,root}){
 const bundle=await loadCommonSchemaBundle(root);return locked(pool,false,c=>applyCommonSchemaTransaction(c,bundle));
}
// Shared only with the explicit, unwired contract verifier. None opens a pool.
export {locked as withCommonSchemaLock,legacyRows as readCommonLegacyRows,classify as classifyCommonLegacy,ledgerState as commonLedgerExists,assertLedger as assertCommonLedger,ledgerDDL as commonLedgerDDL,receipts as readCommonExecutions};
