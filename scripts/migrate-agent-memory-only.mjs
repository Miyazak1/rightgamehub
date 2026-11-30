import {fileURLToPath,pathToFileURL} from 'node:url';
import {loadMigrations} from '../apps/api/src/migrations.mjs';
export function checkMemoryMigrationCatalog(catalog,rows){
 if(catalog.length!==167||catalog.at(-1).name!=='0167_agent_memory_lifecycle.sql'||![166,167].includes(rows.length))throw Error('ENTRY_SCHEMA_BASELINE_REVIEW_REQUIRED');
 const known=new Map(rows.map(x=>[x.version,x.checksum_sha256]));
 for(const m of catalog.slice(0,rows.length))if(known.get(m.version)!==m.checksum)throw Error('ENTRY_SCHEMA_CHECKSUM_MISMATCH');
 return rows.length===167;
}
export async function applyMemoryMigration(pool,directory){
 const catalog=await loadMigrations(directory),c=await pool.connect();
 try{
  await c.query("SELECT pg_advisory_lock(hashtext('gamehub-schema-migrations'))");
  const rows=(await c.query('SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version')).rows;
  if(checkMemoryMigrationCatalog(catalog,rows))return{applied:[],total:167};
  await c.query('BEGIN');
  try{const m=catalog.at(-1);await c.query(m.body);await c.query('INSERT INTO schema_migrations(version,checksum_sha256)VALUES($1,$2)',[m.version,m.checksum]);await c.query('COMMIT');return{applied:[m.name],total:167};}
  catch(error){await c.query('ROLLBACK');throw error;}
 }finally{try{await c.query("SELECT pg_advisory_unlock(hashtext('gamehub-schema-migrations'))");}finally{c.release();}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {createDatabase}=await import('../apps/api/src/database.mjs');
 const db=createDatabase({databaseUrl:process.env.DATABASE_URL,databaseSsl:process.env.DATABASE_SSL==='true'});
 try{console.log(JSON.stringify(await applyMemoryMigration(db.pool,fileURLToPath(new URL('../apps/api/migrations/',import.meta.url)))));}catch(error){console.error(JSON.stringify({code:/^ENTRY_[A-Z_]+$/.test(error.message)?error.message:'ENTRY_MEMORY_MIGRATION_FAILED'}));process.exitCode=1;}finally{await db.close();}
}
