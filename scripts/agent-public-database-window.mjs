// Read-only complement to the cooperative advisory fence. It cannot terminate
// sessions or grant monitoring rights. Missing visibility is a blocking result.
import {isIP} from 'node:net';
import {PUBLICATION_FENCE_KEY} from '../shared/publication-fence.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
async function databaseWindow({pool,database,user,allowedIdleAddresses}){
 if(typeof database!=='string'||typeof user!=='string'||!Array.isArray(allowedIdleAddresses)||
  allowedIdleAddresses.some(value=>!isIP(value)))fail('PUBLIC_RELEASE_DATABASE_SCOPE_REQUIRED');
 const c=await pool.connect();let transaction=false,destroy=false;
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');transaction=true;
  await c.query("SET LOCAL statement_timeout='5s'");
  const identity=(await c.query("SELECT current_database() database,current_user AS username,pg_backend_pid() pid,current_setting('transaction_read_only') readonly")).rows[0];
  if(identity?.database!==database||identity.username!==user||identity.readonly!=='on')fail('PUBLIC_RELEASE_DATABASE_IDENTITY_CHANGED');
  const owners=(await c.query(`SELECT pid FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock' AND granted
   AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
   AND classid=($1::bigint >> 32)::oid AND objid=($1::bigint & 4294967295)::oid AND objsubid=1`,[PUBLICATION_FENCE_KEY])).rows;
  if(owners.length!==1||!Number.isInteger(owners[0].pid))fail('PUBLIC_RELEASE_DATABASE_OWNER_REQUIRED');
  const sessions=(await c.query(`SELECT pid,usename,state,xact_start,backend_type,host(client_addr) client_addr
   FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()`)).rows;
  const counts={activeSessions:0,openTransactions:0,unknownSessions:0,allowedIdleSessions:0,preparedTransactions:0};
  for(const row of sessions){
   if(row.pid===owners[0].pid){if(row.usename!==user||row.xact_start!==null||row.state!=='idle')counts.unknownSessions++;continue;}
   // PG internal workers are not arbitrary SQL clients. An unrecognised or
   // hidden backend type/state is never silently treated as an idle client.
   if(['autovacuum worker','parallel worker','logical replication worker'].includes(row.backend_type)){
    counts.activeSessions++;continue;
   }
   if(row.backend_type!=='client backend'||row.usename!==user||typeof row.state!=='string'||!row.client_addr||!allowedIdleAddresses.includes(row.client_addr))counts.unknownSessions++;
   else if(row.xact_start!==null||row.state.startsWith('idle in transaction'))counts.openTransactions++;
   else if(row.state!=='idle')counts.activeSessions++;
   else counts.allowedIdleSessions++;
  }
  const prepared=(await c.query('SELECT count(*)::int n FROM pg_prepared_xacts WHERE database=current_database()')).rows[0]?.n;
  if(!Number.isSafeInteger(prepared)||prepared<0)fail('PUBLIC_RELEASE_DATABASE_VISIBILITY_INVALID');counts.preparedTransactions=prepared;
  await c.query('ROLLBACK');transaction=false;
  return {clear:counts.activeSessions===0&&counts.openTransactions===0&&counts.unknownSessions===0&&counts.preparedTransactions===0,
   counts,readOnly:true,monitoringPrivilegesGranted:false,connectionsTerminated:false};
 }catch(error){if(transaction)await c.query('ROLLBACK').catch(()=>{destroy=true;});throw error;}finally{c.release(destroy);}
}
export async function inspectPublicationDatabaseWindow({api,qq,fence}){
 if(!api?.pool||!qq?.pool||api.pool===qq.pool||api.database===qq.database||!fence?.assertHeld)fail('PUBLIC_RELEASE_TWO_DATABASES_REQUIRED');
 await fence.assertHeld();const databases={api:await databaseWindow(api),qq:await databaseWindow(qq)};await fence.assertHeld();
 return {clear:databases.api.clear&&databases.qq.clear,databases,crossDatabaseAtomic:false,hostWriterBarrierRequired:true,
  databaseWrites:false,roleCredentialsRestored:false,oldTasksRetried:false};
}
