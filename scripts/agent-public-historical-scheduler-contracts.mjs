// Pure historical scheduler scope, comparison and sequencing contracts.
// Importing this module performs no host, database or scheduler operation.
const ROOT='/www/backup/gamehub';
const fail=m=>{throw Error(m);};
export function parseSchedulerRows(text){let rows;try{rows=JSON.parse(text);}catch{fail('SCHEDULER_QUERY_JSON_INVALID');}if(!Array.isArray(rows)||rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))fail('SCHEDULER_QUERY_ROWS_REQUIRED');return rows;}
export function verifiedSchedulerHeartbeat(row,previous,mode,now=Date.now()){const age=now-Date.parse(row?.heartbeatAt);return !!(row?.instanceId&&row.instanceId!==previous?.instanceId&&Number.isFinite(age)&&age>=-30000&&age<120000&&['idle','waiting'].includes(row.state)&&(mode==='switch'?row.interactionProtocolVersion===1:mode==='rollback'&&row.interactionProtocolVersion==null));}
export function schedulerUpCommand(compose,overlay){
 if(compose.service!=='agent-blog-public-scheduler'||compose.project!=='gamehub-production'||!overlay.startsWith(ROOT+'/agent-scheduler-compat-operation-'))fail('SCHEDULER_SCOPE_REQUIRED');
 // The scheduler has no HTTP healthcheck. Its fresh protocol heartbeat below
 // is the readiness check; Compose --wait is incompatible with some disabled
 // image-level healthchecks and is unnecessary here.
 return[...compose.args,'-f',overlay,'up','-d','--no-deps','--no-build','--pull','never',compose.service];
}
export function comparableScheduler(c){const cfg={...c.Config};delete cfg.Image;delete cfg.Hostname;cfg.Env=(cfg.Env??[]).slice().sort();cfg.Labels=Object.fromEntries(Object.entries(cfg.Labels??{}).filter(([k])=>!k.startsWith('com.docker.compose.')));return{config:cfg,host:c.HostConfig,mounts:c.Mounts.slice().sort((a,b)=>a.Destination.localeCompare(b.Destination)),networks:Object.entries(c.NetworkSettings.Networks??{}).map(([n,v])=>[n,(v.Aliases??[]).slice().sort()]).sort()};}
export async function schedulerSwitchSequence(a){await a.check();await a.record();await a.stop();await a.recheck();await a.up();await a.verify();}
