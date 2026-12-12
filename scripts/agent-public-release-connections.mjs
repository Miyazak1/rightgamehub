// Connections are reconstructed from reviewed live container metadata, never
// from host PG* defaults or a caller-provided replacement database URL.
import {isIP} from 'node:net';
import {canonical,environment,containerReceipt} from './agent-public-release-common.mjs';
const fail=code=>{throw Object.assign(Error(code),{code});};
const stable=receipt=>{const {health,...value}=receipt;return value;};
const same=(a,b)=>canonical(a)===canonical(b),address=value=>String(value??'').replace(/^::ffff:/,'');
const sourceSsl=env=>{if(env.PGSSLMODE==='no-verify')return {rejectUnauthorized:false};return ['prefer','require','verify-ca','verify-full'].includes(env.PGSSLMODE)?true:false;};
export function releaseConnectionOptions({role,review,containers,driver,transport='daemon-network'}){
 if(!['api','qq'].includes(role)||review?.schemaVersion!=='agent-public-release-review-v1'||review.executionLocked!==true||!Array.isArray(review.roles)||!Array.isArray(review.protectedContainers)||!Array.isArray(review.writers)||!Array.isArray(containers)||typeof driver?.Client!=='function'||!['daemon-network','loopback-published'].includes(transport))fail('PUBLIC_RELEASE_CONNECTION_SCOPE_REQUIRED');
 const binding=review.databaseBindings?.[role],entry=review.roles?.find(r=>r.role===role),source=containers.find(c=>c.Id===entry?.original?.id),database=containers.find(c=>c.Id===binding?.id),protectedSource=review.protectedContainers?.find(c=>c.id===binding?.id);
 if(!source||!database||!protectedSource||!same(stable(containerReceipt(source)),stable(entry.original))||!same(stable(containerReceipt(database)),stable(protectedSource))||database.Name!=='/'+binding.container||!source.State.Running||!database.State.Running)fail('PUBLIC_RELEASE_CONNECTION_SOURCE_CHANGED');
 const env=environment(source),network=database.NetworkSettings.Networks[binding.network],sourceNetwork=source.NetworkSettings.Networks[binding.network],raw=env[role==='api'?'DATABASE_URL':'QQ_DATABASE_URL'];
 if(!same({...env},entry.environment)||!network||!sourceNetwork||network.NetworkID!==sourceNetwork.NetworkID||typeof raw!=='string')fail('PUBLIC_RELEASE_CONNECTION_BINDING_REQUIRED');
 let url,user,name,password;try{url=new URL(raw);user=decodeURIComponent(url.username);name=decodeURIComponent(url.pathname.slice(1));password=url.password?decodeURIComponent(url.password):env.PGPASSWORD??'';}catch{fail('PUBLIC_RELEASE_CONNECTION_URL_INVALID');}
 const hostname=url.hostname.replace(/^\[|\]$/g,''),port=Number(url.port||5432),ip=network.IPAddress||network.GlobalIPv6Address;
 if(!['postgres:','postgresql:'].includes(url.protocol)||!user||!name||url.hash||hostname!==binding.host||user!==binding.user||name!==binding.database||port!==binding.port||!Number.isSafeInteger(port)||port<1||port>65535||!isIP(ip)||![binding.container,...network.Aliases??[],network.IPAddress,network.GlobalIPv6Address].includes(hostname))fail('PUBLIC_RELEASE_CONNECTION_BINDING_REQUIRED');
 if(!url.password&&env.PGPASSFILE||!url.port&&env.PGPORT&&Number(env.PGPORT)!==port)fail('PUBLIC_RELEASE_CONNECTION_REFERENCE_REVIEW_REQUIRED');
 let targetHost=ip,targetPort=port;
 if(transport==='loopback-published'){
  const published=database.NetworkSettings.Ports?.[port+'/tcp'];if(!Array.isArray(published)||published.length!==1||published[0].HostIp!=='127.0.0.1'||!/^\d+$/.test(published[0].HostPort)||Number(published[0].HostPort)<1||Number(published[0].HostPort)>65535)fail('PUBLIC_RELEASE_EXISTING_LOOPBACK_BINDING_REQUIRED');
  targetHost='127.0.0.1';targetPort=Number(published[0].HostPort);
 }
 if(/[\0\r\n]/.test(password))fail('PUBLIC_RELEASE_CONNECTION_SECRET_REFERENCE_REVIEW_REQUIRED');
 let parsed;try{parsed=new driver.Client({connectionString:raw,user,database:name,host:hostname,port,password:()=>password,ssl:role==='api'?(env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:false):sourceSsl(env)}).connectionParameters;}catch{fail('PUBLIC_RELEASE_CONNECTION_OPTIONS_REVIEW_REQUIRED');}
 if(parsed.user!==user||parsed.database!==name||parsed.host!==hostname||Number(parsed.port)!==port)fail('PUBLIC_RELEASE_CONNECTION_OPTIONS_CHANGED');
 let ssl=parsed.ssl;if(ssl){ssl={...(ssl===true?{}:ssl),...(!isIP(hostname)?{servername:hostname}:{})};}
 const options={host:targetHost,port:targetPort,user,database:name,password:()=>password,ssl,max:4,idleTimeoutMillis:30000,connectionTimeoutMillis:5000,application_name:'agent-public-release-'+role,client_encoding:'UTF8',options:(parsed.options?String(parsed.options)+' ':'')+'-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=5000'};
 const declaredAddresses=review.writers.map(w=>containers.find(c=>c.Id===w.id)?.NetworkSettings?.Networks?.[binding.network]?.IPAddress).filter(v=>isIP(v));
 return {options,identity:{database:name,user,serverAddress:ip,serverPort:port,sourceId:database.Id,transport},source:{container:containerReceipt(database),database:name,user,port,password},declaredAddresses};
}
export async function openPublicReleaseConnections({review,containers,driver,transport='daemon-network'}){
 if(typeof driver?.Pool!=='function'||review?.databaseBindings?.api?.id===review?.databaseBindings?.qq?.id)fail('PUBLIC_RELEASE_DISTINCT_SOURCE_CONNECTIONS_REQUIRED');
 const prepared=Object.fromEntries(['api','qq'].map(role=>[role,releaseConnectionOptions({role,review,containers,driver,transport})])),connections={},pools=[];
 try{
  for(const role of ['api','qq']){
   const p=prepared[role],pool=new driver.Pool(p.options);pools.push(pool);
   const row=(await pool.query("SELECT current_database() AS database,current_user AS username,host(inet_server_addr()) AS server_address,inet_server_port() AS server_port,host(inet_client_addr()) AS client_address,current_setting('default_transaction_read_only') AS readonly")).rows[0];
   if(row?.database!==p.identity.database||row.username!==p.identity.user||address(row.server_address)!==address(p.identity.serverAddress)||row.server_port!==p.identity.serverPort||!isIP(row.client_address)||row.readonly!=='on')fail('PUBLIC_RELEASE_LIVE_DATABASE_BINDING_MISMATCH');
   connections[role]={pool,database:p.identity.database,user:p.identity.user,allowedIdleAddresses:[...new Set([row.client_address,...p.declaredAddresses])],identity:p.identity};
  }
  return {...connections,sources:Object.fromEntries(['api','qq'].map(r=>[r,prepared[r].source])),close:async()=>{for(const pool of pools)await pool.end();}};
 }catch(error){for(const pool of pools)await pool.end().catch(()=>{});if(error.code?.startsWith('PUBLIC_RELEASE_'))throw error;fail('PUBLIC_RELEASE_DATABASE_CONNECTION_FAILED');}
}
