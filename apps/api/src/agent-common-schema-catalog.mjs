// Read-only pg_catalog collector. It never reads business rows or sequence values.
import {createHash} from 'node:crypto';
export const CATALOG_COLLECTOR_VERSION='common-catalog-v1';
export const canonical=value=>JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
export const catalogSha=value=>createHash('sha256').update(typeof value==='string'?value:canonical(value)).digest('hex');
const sorted=rows=>rows.sort((a,b)=>canonical(a).localeCompare(canonical(b),'en'));
const owner="CASE WHEN pg_get_userbyid(%s)=current_user THEN '@owner' ELSE pg_get_userbyid(%s) END";
const own=expr=>owner.replaceAll('%s',expr);
function acl(expr,ownerExpr,kind){const code=kind==='relation'?`CASE WHEN c.relkind='S' THEN 'S'::"char" ELSE 'r'::"char" END`:`'${kind}'`;return `(SELECT coalesce(jsonb_agg(jsonb_build_array(CASE WHEN a.grantor=${ownerExpr} THEN '@owner' ELSE pg_get_userbyid(a.grantor) END,CASE WHEN a.grantee=0 THEN '@public' WHEN a.grantee=${ownerExpr} THEN '@owner' ELSE pg_get_userbyid(a.grantee) END,a.privilege_type,a.is_grantable) ORDER BY a.grantor,a.grantee,a.privilege_type,a.is_grantable),'[]'::jsonb) FROM aclexplode(coalesce(${expr},acldefault(${code},${ownerExpr}))) a)`;}
export async function discoverCommonCatalogScope(c){
 const relations=(await c.query("SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','c','f') AND relname NOT IN ('schema_stream_executions','schema_stream_observations') ORDER BY relname")).rows.map(r=>r.relname);
 const functions=(await c.query("SELECT p.oid::regprocedure::text AS identity FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname NOT IN ('schema_stream_reject_mutation','reject_agent_common_audit_mutation') ORDER BY identity")).rows.map(r=>r.identity);
 const types=(await c.query("SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace LEFT JOIN pg_class c ON c.oid=t.typrelid WHERE n.nspname='public' AND (t.typtype IN ('e','d','r','m') OR c.relkind='c') ORDER BY t.typname")).rows.map(r=>r.typname);
 // Database locale must not determine the signed inventory ordering.
 return {relations:relations.sort(),functions:functions.sort(),types:types.sort()};
}
export async function collectCommonCatalog(c,scope,{constraintDetails=false}={}){
 await c.query('SET LOCAL search_path=pg_catalog,public');
 const records={},add=(key,value)=>{if(Object.hasOwn(records,key))throw Error('COMMON_CATALOG_DUPLICATE');records[key]=catalogSha(value);};
 const server=(await c.query("SELECT current_setting('server_version_num')::int/10000 AS major,pg_encoding_to_char(d.encoding) AS encoding,d.datcollate,d.datctype,d.datlocprovider FROM pg_database d WHERE d.datname=current_database()")).rows[0];
 if(![16,17].includes(server.major))throw Error('COMMON_CATALOG_SERVER_UNSUPPORTED');add('environment',server);
 if((await c.query("SELECT count(*)::int n FROM pg_event_trigger WHERE evtenabled<>'D'")).rows[0].n)throw Error('COMMON_UNEXPECTED_EVENT_TRIGGER');
 add('namespace',(await c.query(`SELECT nspname,${own('nspowner')} AS owner,${acl('nspacl','nspowner','n')} AS acl FROM pg_namespace WHERE nspname='public'`)).rows);
 add('extensions',(await c.query(`SELECT extname,extversion,n.nspname AS schema,CASE WHEN extname='plpgsql' AND extowner=(SELECT datdba FROM pg_database WHERE datname='template0') THEN '@system' ELSE ${own('extowner')} END AS owner,extrelocatable FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace ORDER BY extname`)).rows);
 const rels=(await c.query(`SELECT c.oid,c.relname,c.relkind,c.relpersistence,c.relreplident,c.relrowsecurity,c.relforcerowsecurity,c.relispartition,c.reloptions,pg_get_expr(c.relpartbound,c.oid) AS partition_bound,
  CASE WHEN c.relkind='p' THEN pg_get_partkeydef(c.oid) END AS partition_key,${own('c.relowner')} AS owner,${acl('c.relacl','c.relowner','relation')} AS acl,
  coalesce(t.spcname,'@default') AS tablespace FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_tablespace t ON t.oid=c.reltablespace WHERE n.nspname='public' AND c.relname=ANY($1::text[])`,[scope.relations])).rows;
 if(rels.length!==scope.relations.length)throw Error('COMMON_CATALOG_RELATION_MISSING');
 // Batch by relation to keep the observation window bounded on nonlocal links.
 const oids=rels.map(r=>r.oid),group=rows=>{const m=new Map();for(const row of rows){const id=String(row.relation_oid);delete row.relation_oid;if(!m.has(id))m.set(id,[]);m.get(id).push(row);}return id=>m.get(String(id))??[];};
 const columns=group((await c.query(`SELECT a.attrelid AS relation_oid,a.attname,a.attnum,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,a.attidentity,a.attgenerated,a.attndims,a.attstorage,a.attcompression,a.attoptions,a.attfdwoptions,a.attstattarget,
   pg_get_expr(d.adbin,d.adrelid) AS default_expr,CASE WHEN a.attcollation<>0 THEN a.attcollation::regcollation::text END AS collation,${acl('a.attacl','r.relowner','c')} AS acl
   FROM pg_attribute a JOIN pg_class r ON r.oid=a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=ANY($1::oid[]) AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attrelid,a.attnum`,[oids])).rows);
 const constraints=group((await c.query(`SELECT conrelid AS relation_oid,conname,contype,condeferrable,condeferred,convalidated,connoinherit,pg_get_constraintdef(oid,false) AS definition FROM pg_constraint WHERE conrelid=ANY($1::oid[])`,[oids])).rows);
 const indexes=group((await c.query(`SELECT x.indrelid AS relation_oid,i.relname,${own('i.relowner')} AS owner,i.reloptions,coalesce(t.spcname,'@default') AS tablespace,x.indisunique,x.indnullsnotdistinct,x.indisprimary,x.indisexclusion,x.indimmediate,x.indisvalid,x.indisready,x.indislive,x.indisclustered,x.indisreplident,pg_get_indexdef(i.oid) AS definition FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid LEFT JOIN pg_tablespace t ON t.oid=i.reltablespace WHERE x.indrelid=ANY($1::oid[])`,[oids])).rows);
 const triggers=group((await c.query(`SELECT t.tgrelid AS relation_oid,t.tgfoid,t.tgisinternal,CASE WHEN NOT t.tgisinternal THEN t.tgname END AS name,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred,t.tgnargs,encode(t.tgargs,'hex') AS args,t.tgqual IS NOT NULL AS has_when,t.tgoldtable,t.tgnewtable,
   p.oid::regprocedure::text AS function,con.conname AS constraint_name,CASE WHEN t.tgconstrrelid<>0 THEN t.tgconstrrelid::regclass::text END AS constraint_relation,
   CASE WHEN NOT t.tgisinternal THEN pg_get_triggerdef(t.oid,false) END AS definition FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid LEFT JOIN pg_constraint con ON con.oid=t.tgconstraint WHERE t.tgrelid=ANY($1::oid[])`,[oids])).rows);
 const rules=group((await c.query('SELECT ev_class AS relation_oid,rulename,ev_type,ev_enabled,is_instead,pg_get_ruledef(oid,false) AS definition FROM pg_rewrite WHERE ev_class=ANY($1::oid[])',[oids])).rows);
 const policies=group((await c.query(`SELECT polrelid AS relation_oid,polname,polcmd,polpermissive,ARRAY(SELECT CASE WHEN role=0 THEN '@public' ELSE pg_get_userbyid(role) END FROM unnest(polroles) role ORDER BY role) AS roles,pg_get_expr(polqual,polrelid) AS qual,pg_get_expr(polwithcheck,polrelid) AS withcheck FROM pg_policy WHERE polrelid=ANY($1::oid[])`,[oids])).rows);
 const inherits=group((await c.query('SELECT inhrelid AS relation_oid,inhparent::regclass::text AS parent,inhseqno FROM pg_inherits WHERE inhrelid=ANY($1::oid[]) ORDER BY inhseqno',[oids])).rows);
 const sequences=group((await c.query(`SELECT s.seqrelid AS relation_oid,format_type(s.seqtypid,NULL) AS type,s.seqstart::text,s.seqincrement::text,s.seqmax::text,s.seqmin::text,s.seqcache::text,s.seqcycle,ARRAY(SELECT r.refobjid::regclass::text||':'||coalesce(a.attname,'')||':'||r.deptype::text FROM pg_depend r LEFT JOIN pg_attribute a ON a.attrelid=r.refobjid AND a.attnum=r.refobjsubid WHERE r.classid='pg_class'::regclass AND r.objid=s.seqrelid AND r.refclassid='pg_class'::regclass ORDER BY 1) AS dependencies FROM pg_sequence s WHERE s.seqrelid=ANY($1::oid[])`,[oids])).rows);
 const triggerFunctions=new Set(),details={};
 for(const rel of rels){
  const oid=rel.oid,name=rel.relname;delete rel.oid;add('relation:'+name,rel);add('columns:'+name,columns(oid));add('constraints:'+name,sorted(constraints(oid)));add('indexes:'+name,sorted(indexes(oid)));
  if(constraintDetails&&['multiplayer_game_modes','multiplayer_rule_submissions'].includes(name))details['constraints:'+name]=constraints(oid);
  const attached=triggers(oid);for(const t of attached){triggerFunctions.add(t.tgfoid);delete t.tgfoid;}add('triggers:'+name,sorted(attached));
  add('rules:'+name,sorted(rules(oid)));add('policies:'+name,sorted(policies(oid)));add('inherits:'+name,inherits(oid));if(rel.relkind==='S')add('sequence:'+name,sequences(oid));
 }
 const fns=(await c.query(`SELECT p.oid,p.oid::regprocedure::text AS identity,CASE WHEN n.nspname='pg_catalog' AND p.proowner=(SELECT datdba FROM pg_database WHERE datname='template0') THEN '@system' ELSE ${own('p.proowner')} END AS owner,${acl('p.proacl','p.proowner','f')} AS acl,
  p.prokind,p.proleakproof,p.proisstrict,p.prosecdef,p.provolatile,p.proparallel,p.procost::text,p.prorows::text,p.proconfig,pg_get_functiondef(p.oid) AS definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.oid=ANY($1::oid[]) OR (n.nspname='public' AND p.oid::regprocedure::text=ANY($2::text[]))`,[[...triggerFunctions],scope.functions])).rows;
 for(const identity of scope.functions)if(!fns.some(f=>f.identity===identity))throw Error('COMMON_CATALOG_FUNCTION_MISSING');
 for(const fn of fns){const key=catalogSha(fn.identity);delete fn.oid;add('function:'+key,fn);}
 for(const name of scope.types){
  const type=(await c.query(`SELECT t.oid,t.typname,t.typtype,${own('t.typowner')} AS owner,${acl('t.typacl','t.typowner','T')} AS acl,t.typnotnull,format_type(t.typbasetype,t.typtypmod) AS base,t.typdefault,CASE WHEN t.typcollation<>0 THEN t.typcollation::regcollation::text END AS collation,t.typrelid FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND t.typname=$1`,[name])).rows[0];
  if(!type)throw Error('COMMON_CATALOG_TYPE_MISSING');const oid=type.oid;delete type.oid;delete type.typrelid;
  type.enums=(await c.query('SELECT enumlabel,enumsortorder FROM pg_enum WHERE enumtypid=$1 ORDER BY enumsortorder',[oid])).rows;
  type.constraints=(await c.query('SELECT conname,convalidated,pg_get_constraintdef(oid,false) AS definition FROM pg_constraint WHERE contypid=$1 ORDER BY conname',[oid])).rows;
  type.range=(await c.query("SELECT rngsubtype::regtype::text AS subtype,n.nspname||'.'||o.opcname AS opclass,rngcanonical::regprocedure::text AS canonical,rngsubdiff::regprocedure::text AS subdiff FROM pg_range r JOIN pg_opclass o ON o.oid=r.rngsubopc JOIN pg_namespace n ON n.oid=o.opcnamespace WHERE rngtypid=$1 OR rngmultitypid=$1",[oid])).rows;
  add('type:'+name,type);
 }
 return {major:server.major,records:Object.fromEntries(Object.entries(records).sort(([a],[b])=>a.localeCompare(b,'en'))),...(constraintDetails?{constraintDetails:details}:{})};
}
