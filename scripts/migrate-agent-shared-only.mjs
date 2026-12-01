import {fileURLToPath,pathToFileURL} from 'node:url';
import {loadMigrations} from '../apps/api/src/migrations.mjs';

export function checkSharedMigrationCatalog(catalog,rows){
 if(catalog.length!==168||catalog[166]?.name!=='0167_agent_memory_lifecycle.sql'||catalog[167]?.name!=='0168_agent_shared_conversations.sql'||![166,167,168].includes(rows.length))throw Error('ENTRY_SHARED_SCHEMA_BASELINE_REQUIRED');
 for(let i=0;i<rows.length;i++)if(rows[i].version!==catalog[i].version||rows[i].checksum_sha256!==catalog[i].checksum)throw Error('ENTRY_SHARED_SCHEMA_CHECKSUM_MISMATCH');
 return catalog.slice(rows.length);
}

// One transaction for the missing, explicitly reviewed suffix. A failed 0168
// must not leave a newly applied 0167 behind. Existing schemas are never undone.
export async function applySharedMigration(pool,directory){
 const catalog=await loadMigrations(directory),c=await pool.connect();
 try{
  await c.query("SELECT pg_advisory_lock(hashtext('gamehub-schema-migrations'))");
  const rows=(await c.query('SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version')).rows;
  const pending=checkSharedMigrationCatalog(catalog,rows);
  if(!pending.length)return{applied:[],total:168};
  await c.query('BEGIN');
  try{
   for(const m of pending){await c.query(m.body);await c.query('INSERT INTO schema_migrations(version,checksum_sha256)VALUES($1,$2)',[m.version,m.checksum]);}
   await c.query('COMMIT');return{applied:pending.map(m=>m.name),total:168};
  }catch(error){await c.query('ROLLBACK');throw error;}
 }finally{try{await c.query("SELECT pg_advisory_unlock(hashtext('gamehub-schema-migrations'))");}finally{c.release();}}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const {createDatabase}=await import('../apps/api/src/database.mjs');
 const db=createDatabase({databaseUrl:process.env.DATABASE_URL,databaseSsl:process.env.DATABASE_SSL==='true'});
 try{console.log(JSON.stringify(await applySharedMigration(db.pool,fileURLToPath(new URL('../apps/api/migrations/',import.meta.url)))));}catch(error){console.error(JSON.stringify({code:/^ENTRY_[A-Z_]+$/.test(error.message)?error.message:'ENTRY_SHARED_MIGRATION_FAILED'}));process.exitCode=1;}finally{await db.close();}
}
