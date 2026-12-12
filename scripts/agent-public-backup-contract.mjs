// Public, side-effect-free contracts. Backup execution belongs to the fenced,
// versioned backup controller; this module has no operator CLI or database code.
import {digest,environment} from './agent-public-release-common.mjs';
const fail=()=>{throw Error('BACKUP_COMMAND_REFUSED');};
const identifier=value=>typeof value==='string'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
const container=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(value);
const options='PGOPTIONS=-c default_transaction_read_only=on -c lock_timeout=10000 -c statement_timeout=0';
export function assertBackupDockerCommand(args){
 if(!Array.isArray(args)||args.some(v=>typeof v!=='string'||/[\0\r\n]/.test(v)))fail();
 if(args.length===2&&args[0]==='ps'&&args[1]==='-aq')return;
 if(args[0]==='inspect'&&args.length>=2&&args.slice(1).every(container))return;
 if(args[0]!=='exec')fail();
 if(args.length===5&&args[1]==='-i'&&container(args[2])&&args[3]==='pg_restore'&&['--list','--file=/dev/null'].includes(args[4]))return;
 const start=args[1]==='-i'?2:1;
 if(args[start]!=='-e'||args[start+1]!==options||!container(args[start+2]))fail();
 const command=args[start+3],tail=args.slice(start+4);
 if(command==='pg_dump'&&tail.length===7&&tail[0]==='-U'&&identifier(tail[1])&&tail[2]==='-d'&&identifier(tail[3])&&tail[4]==='--format=custom'&&tail[5]==='--no-password'&&tail[6]==='--lock-wait-timeout=10s')return;
 if(command==='psql'&&tail.length===10&&tail[0]==='-X'&&tail[1]==='-U'&&identifier(tail[2])&&tail[3]==='-d'&&identifier(tail[4])&&tail.slice(5,9).join(' ')==='-At -v ON_ERROR_STOP=1 -c'&&/^SELECT\b/.test(tail[9])&&!/;|\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|ANALYZE|SET|RESET)\b/i.test(tail[9]))return;
 fail();
}
export function backupSnapshot(containers){
 return containers.map(c=>{environment(c);return {name:c.Name,id:c.Id,image:c.Image,running:c.State.Running,startedAt:c.State.StartedAt,restartCount:c.RestartCount,
  configurationSha256:digest([c.Config,c.HostConfig,(c.Mounts??[]).slice().sort((a,b)=>a.Destination.localeCompare(b.Destination)),Object.entries(c.NetworkSettings.Networks??{}).map(([name,n])=>[name,(n.Aliases??[]).slice().sort()]).sort((a,b)=>a[0].localeCompare(b[0]))])};}).sort((a,b)=>a.id.localeCompare(b.id));
}
export function assertBackupSnapshotUnchanged(before,after){if(digest(before)!==digest(after))throw Error('EXISTING_CONTAINER_CHANGED_REVIEW_REQUIRED');}
