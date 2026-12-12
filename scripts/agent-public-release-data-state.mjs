// Read-only publication evidence. Streams table rows into SHA-256; row values
// never leave this module. No database URL discovery, privilege grant or CLI.
import {createHash} from 'node:crypto';
import {canonical,digest} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const commonMetadata=new Set(['schema_stream_executions','schema_stream_observations','schema_stream_transitions','schema_stream_restore_bindings']);
const quote=value=>{if(typeof value!=='string'||!value||value.includes('\0')||Buffer.byteLength(value)>63)fail('PUBLIC_RELEASE_DATA_IDENTIFIER_INVALID');return '"'+value.replaceAll('"','""')+'"';};
const signature=value=>digest({schemaVersion:value.schemaVersion,role:value.role,database:value.database,user:value.user,major:value.major,privileges:value.privileges,tables:value.tables,sequences:value.sequences});
function validate(value){
 if(value?.schemaVersion!=='agent-public-release-data-state-v1'||!['api','qq'].includes(value.role)||typeof value.database!=='string'||typeof value.user!=='string'||![16,17].includes(value.major)||value.readOnly!==true||value.schemaDefinitionsCovered!==false||!Array.isArray(value.tables)||value.tables.length>2048||!Array.isArray(value.sequences)||value.sequences.length>2048||Object.keys(value.privileges??{}).sort().join(',')!=='bypassRls,createDatabase,createRole,inherit,replication,superuser'||Object.values(value.privileges).some(v=>typeof v!=='boolean'))fail('PUBLIC_RELEASE_DATA_STATE_INVALID');
 const seen=new Set();let previous;
 for(const table of value.tables){
  quote(table.schema);quote(table.name);const key=canonical([table.schema,table.name]);
  if(seen.has(key)||previous!==undefined&&Buffer.compare(Buffer.from(previous),Buffer.from(key))>=0||!['r','p','m'].includes(table.kind)||!Number.isSafeInteger(table.rows)||table.rows<0||!/^([a-f0-9]{64})$/.test(table.sha256??'')||Object.keys(table).sort().join(',')!=='kind,name,rows,schema,sha256'||table.schema==='public'&&commonMetadata.has(table.name))fail('PUBLIC_RELEASE_DATA_STATE_INVALID');seen.add(key);previous=key;
 }
 let previousSequence;for(const sequence of value.sequences){quote(sequence.schema);quote(sequence.name);const key=canonical([sequence.schema,sequence.name]);if(previousSequence!==undefined&&Buffer.compare(Buffer.from(previousSequence),Buffer.from(key))>=0||typeof sequence.isCalled!=='boolean'||typeof sequence.cycle!=='boolean'||Object.keys(sequence).sort().join(',')!=='cacheSize,cycle,incrementBy,isCalled,lastValue,maxValue,minValue,name,schema,startValue'||['lastValue','startValue','minValue','maxValue','incrementBy','cacheSize'].some(k=>typeof sequence[k]!=='string'||! /^-?[0-9]{1,19}$/.test(sequence[k])))fail('PUBLIC_RELEASE_DATA_STATE_INVALID');previousSequence=key;}
 if(signature(value)!==value.snapshotSha256)fail('PUBLIC_RELEASE_DATA_STATE_DIGEST_INVALID');return value;
}
function hashRows(client,Query,table,maximumRowBytes,maximumRows){
 return new Promise((resolve,reject)=>{
  let rows=0,error=null;const hash=createHash('sha256'),q=new Query({text:'SELECT pg_catalog.to_jsonb(t)::text AS payload FROM '+quote(table.schema)+'.'+quote(table.name)+' t ORDER BY pg_catalog.to_jsonb(t)::text COLLATE "C"',rowMode:'array'});
  q.on('row',row=>{
   if(error)return;
   if(!Array.isArray(row)||row.length!==1||typeof row[0]!=='string'||Buffer.byteLength(row[0])>maximumRowBytes||++rows>maximumRows){error=Object.assign(Error('PUBLIC_RELEASE_DATA_STREAM_LIMIT'),{code:'PUBLIC_RELEASE_DATA_STREAM_LIMIT'});return;}
   const bytes=Buffer.from(row[0]),frame=Buffer.alloc(8);frame.writeBigUInt64BE(BigInt(bytes.length));hash.update(frame);hash.update(bytes);
  });
  q.once('error',cause=>reject(error??Object.assign(Error('PUBLIC_RELEASE_DATA_STREAM_FAILED'),{code:'PUBLIC_RELEASE_DATA_STREAM_FAILED',sqlState:/^[A-Z0-9]{5}$/.test(cause?.code??'')?cause.code:null})));
  q.once('end',()=>error?reject(error):resolve({...table,rows,sha256:hash.digest('hex')}));
  try{client.query(q);}catch{reject(Object.assign(Error('PUBLIC_RELEASE_DATA_STREAM_FAILED'),{code:'PUBLIC_RELEASE_DATA_STREAM_FAILED'}));}
 });
}
export async function captureReleaseDataState({pool,Query,role,database,user,maximumRowBytes=64*1024**2,maximumRows=10000000}){
 if(typeof pool?.connect!=='function'||typeof Query!=='function'||!['api','qq'].includes(role)||typeof database!=='string'||typeof user!=='string'||!Number.isSafeInteger(maximumRowBytes)||maximumRowBytes<1||maximumRowBytes>64*1024**2||!Number.isSafeInteger(maximumRows)||maximumRows<1||maximumRows>10000000)fail('PUBLIC_RELEASE_DATA_SCOPE_REQUIRED');
 const client=await pool.connect();let transaction=false,destroy=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');transaction=true;
  await client.query("SET LOCAL statement_timeout='30s'");await client.query('SET LOCAL search_path=pg_catalog,public');await client.query("SET LOCAL timezone='UTC'");await client.query("SET LOCAL datestyle='ISO, YMD'");await client.query("SET LOCAL bytea_output='hex'");await client.query('SET LOCAL extra_float_digits=3');
  const identity=(await client.query("SELECT current_database() AS database,current_user AS username,current_setting('transaction_read_only') AS readonly,current_setting('server_version_num')::int AS version,current_setting('client_encoding') AS encoding")).rows[0];
  if(identity?.database!==database||identity.username!==user||identity.readonly!=='on'||identity.encoding!=='UTF8'||![16,17].includes(Math.floor(identity.version/10000)))fail('PUBLIC_RELEASE_DATA_DATABASE_IDENTITY_CHANGED');
  const privileges=(await client.query('SELECT rolsuper AS superuser,rolcreatedb AS "createDatabase",rolcreaterole AS "createRole",rolinherit AS inherit,rolreplication AS replication,rolbypassrls AS "bypassRls" FROM pg_roles WHERE rolname=current_user')).rows[0];
  const relations=(await client.query("SELECT c.oid::text AS oid,n.nspname AS schema,c.relname AS name,c.relkind AS kind,c.relrowsecurity AS rls,c.relforcerowsecurity AS \"forceRls\",pg_get_userbyid(c.relowner) AS owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT LIKE 'pg\\_%' ESCAPE '\\' AND n.nspname<>'information_schema' AND c.relkind IN ('r','p','m','f','S') ORDER BY n.nspname COLLATE \"C\",c.relname COLLATE \"C\"")).rows;
  if(relations.length>2048||relations.some(t=>t.kind==='f'))fail('PUBLIC_RELEASE_DATA_RELATION_REVIEW_REQUIRED');
  if(!privileges.superuser&&!privileges.bypassRls&&relations.some(t=>t.rls&&(t.forceRls||t.owner!==user)))fail('PUBLIC_RELEASE_DATA_RLS_VISIBILITY_REQUIRED');
  const tables=[],sequences=[];
  for(const table of relations){
   if(table.kind==='S'){
    const current=(await client.query('SELECT last_value::text AS "lastValue",is_called AS "isCalled" FROM '+quote(table.schema)+'.'+quote(table.name))).rows[0];
    const configuration=(await client.query('SELECT seqstart::text AS "startValue",seqincrement::text AS "incrementBy",seqmin::text AS "minValue",seqmax::text AS "maxValue",seqcache::text AS "cacheSize",seqcycle AS cycle FROM pg_sequence WHERE seqrelid=$1::oid',[table.oid])).rows[0];
    sequences.push({schema:table.schema,name:table.name,...current,...configuration});
   }else if(!(table.schema==='public'&&commonMetadata.has(table.name)))tables.push(await hashRows(client,Query,{schema:table.schema,name:table.name,kind:table.kind},maximumRowBytes,maximumRows));
  }
  tables.sort((a,b)=>Buffer.compare(Buffer.from(canonical([a.schema,a.name])),Buffer.from(canonical([b.schema,b.name]))));
  sequences.sort((a,b)=>Buffer.compare(Buffer.from(canonical([a.schema,a.name])),Buffer.from(canonical([b.schema,b.name]))));
  await client.query('ROLLBACK');transaction=false;
  const result={schemaVersion:'agent-public-release-data-state-v1',role,database,user,major:Math.floor(identity.version/10000),privileges,tables,sequences,readOnly:true,schemaDefinitionsCovered:false};result.snapshotSha256=signature(result);return validate(result);
 }catch(error){if(transaction)await client.query('ROLLBACK').catch(()=>{destroy=true;});if(typeof error.code==='string'&&error.code.startsWith('PUBLIC_RELEASE_'))throw error;fail('PUBLIC_RELEASE_DATA_READ_FAILED');}
 finally{client.release(destroy);}
}
export function assertReleaseDataUnchanged(before,after){
 validate(before);validate(after);if(before.snapshotSha256!==after.snapshotSha256)fail('PUBLIC_RELEASE_PRESERVED_DATA_CHANGED');
 return {unchanged:true,snapshotSha256:before.snapshotSha256,tables:before.tables.length,sequences:before.sequences.length,rows:before.tables.reduce((n,t)=>n+t.rows,0),readOnly:true,schemaDefinitionsCovered:false};
}
export function assertReleaseInitializationReady(state){
 validate(state);const expected=state.role==='api'?['public','guess_baike_puzzles']:['mooyu_qq','control_settings'];
 if(!state.tables.some(t=>t.schema===expected[0]&&t.name===expected[1]&&t.rows>0))fail('PUBLIC_RELEASE_SOURCE_INITIALIZATION_REVIEW_REQUIRED');
 return {ready:true,sourceInitialized:true,sourceWrites:false};
}
