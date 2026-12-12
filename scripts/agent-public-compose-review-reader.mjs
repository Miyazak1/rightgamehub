// Capability supplied by the caller; this adapter has no subprocess or default host runner.
// Historical review helpers can inspect metadata/read SQL through that callback only.
import path from 'node:path';
const fail=code=>{throw Error(code);};
const identifier=value=>typeof value==='string'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
const containerName=value=>typeof value==='string'&&/^\/?[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value);
export class PublicComposeReviewReader {
 constructor(record,{run}={}){
  if(typeof record!=='string'||!record||record.includes('\0')||typeof run!=='function')fail('EXPLICIT_COMPOSE_REVIEW_RUNNER_REQUIRED');
  this.record=path.resolve(record);this.run=run;
 }
 inspect(name){
  if(!containerName(name))fail('COMPOSE_REVIEW_CONTAINER_REQUIRED');
  const result=JSON.parse(this.run(['inspect',name]));
  if(!Array.isArray(result)||result.length!==1||!result[0]||typeof result[0]!=='object'||Array.isArray(result[0]))fail('COMPOSE_REVIEW_INSPECTION_REQUIRED');
  return result[0];
 }
 sql(db,sql,{readonly=true}={}){
  if(!db||!containerName(db.container)||!identifier(db.user)||!identifier(db.database))fail('DATABASE_IDENTIFIER_INVALID');
  if(readonly!==true||typeof sql!=='string'||!/^SELECT\b/.test(sql)||/;|\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|ANALYZE|SET|RESET)\b/i.test(sql))fail('READONLY_SQL_REQUIRED');
  const result=this.run(['exec','-e','PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000',db.container,'psql','-X','-U',db.user,'-d',db.database,'-At','-v','ON_ERROR_STOP=1','-c',sql]);
  if(typeof result!=='string'||!result.trim())fail('COMPOSE_REVIEW_SQL_RESULT_REQUIRED');
  return result;
 }
 jsonSQL(db,sql){return JSON.parse(this.sql(db,sql)||'null');}
 exists(db,table){
  if(typeof table!=='string'||!/^(?:[a-z_][a-z0-9_]*\.)?[a-z_][a-z0-9_]*$/.test(table))fail('COMPOSE_REVIEW_TABLE_REQUIRED');
  return this.sql(db,`SELECT CASE WHEN to_regclass('${table}') IS NULL THEN 0 ELSE 1 END`)==='1';
 }
}
