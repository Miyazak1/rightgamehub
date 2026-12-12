// Pure historical operator contracts: supplied callbacks only.
// Importing this module performs no host I/O and grants no operation authority.
const fail=code=>{throw Error(code);};
const env=c=>Object.fromEntries(c.Config.Env.map(v=>{const n=v.indexOf('=');return[v.slice(0,n),v.slice(n+1)];}));
export const UPDATE_NAMES=['gamehub-production-api-1','gamehub-production-agent-interactions-1'];
export function comparableUpdate(c){const config={...c.Config};delete config.Image;delete config.Hostname;config.Env=config.Env.slice().sort();config.Labels=Object.fromEntries(Object.entries(config.Labels??{}).filter(([k])=>!k.startsWith('com.docker.compose.')));return {config,host:c.HostConfig,mounts:c.Mounts.map(m=>[m.Type,m.Name??'',m.Source,m.Destination,m.RW]).sort(),networks:Object.entries(c.NetworkSettings.Networks??{}).map(([k,v])=>[k,v.Aliases.slice().sort()]).sort()};}
export async function updateSequence(a){await a.preflight();await a.record();await a.stopExecutor();await a.stopApi();await a.recheck();await a.backup();await a.startApi();await a.bootstrap();await a.startExecutor();await a.verify();}
export function database(c,container,key='DATABASE_URL'){const u=new URL(env(c)[key]);const d={container,user:decodeURIComponent(u.username),database:decodeURIComponent(u.pathname.slice(1))};if(![d.user,d.database].every(v=>/^[A-Za-z_][A-Za-z0-9_]*$/u.test(v)))fail('DATABASE_IDENTITY_INVALID');return d;}
export function ensureUpdateWindow({interactions,runs,stages,blockingEvents,nextFire},now=Date.now()){
 if([interactions,runs,stages,blockingEvents].some(n=>n!==0))fail('ACTIVE_TASKS_OR_DELIVERIES');
 if(!Number.isFinite(Date.parse(nextFire))||Date.parse(nextFire)-now<45*60000)fail('SCHEDULE_WINDOW_TOO_CLOSE');
}
export function assertScheduleWindow(plans,now=Date.now()){
 if(!Array.isArray(plans)||!plans.length)fail('EXISTING_SCHEDULE_REQUIRED');
 for(const p of plans.filter(p=>p.enabled)){const next=Date.parse(p.next_fire_at);if(!Number.isFinite(next)||next-now<45*60000)fail('SCHEDULE_WINDOW_TOO_CLOSE_OR_OVERDUE');}
}
export async function performAuthorizedDeployment(a){
 await a.preflight();await a.prepare();await a.verifyPrepared();await a.upgrade();await a.verifyFinal();
}
export async function qqAuthRecoverySequence(a){await a.check();await a.record();await a.build();await a.stop();await a.cooldown();await a.backup();await a.start();await a.verify();}
