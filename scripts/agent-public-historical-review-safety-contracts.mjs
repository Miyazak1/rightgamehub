// Exact historical read-only command and closed-worker review contracts.
// Importing or calling performs no host I/O or service/data mutation.
const fail=m=>{throw Error(m);};
export function assertReadOnlyDocker(args){
 if(args[0]==='inspect'&&args.length>=2)return;
 if(args[0]==='image'&&args[1]==='inspect')return;
 if(args[0]==='ps'&&args.includes('-aq'))return;
 if(args[0]==='compose'&&args.slice(-3).join(' ')==='config --format json'&&!args.some(v=>['up','down','run','start','stop','restart','create','rm','kill','exec'].includes(v)))return;
 if(args[0]==='exec'&&args.includes('psql')&&args.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000')&&args.at(-2)==='-c'&&/^SELECT\b/.test(args.at(-1))&&!/;|\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|VACUUM|ANALYZE|SET|RESET)\b/i.test(args.at(-1)))return;
 fail('GENERATOR_MUTATING_DOCKER_COMMAND_REFUSED');
}
export function isOutsidePaperWorker(c,roles){const text=[...(c.Config.Entrypoint??[]),...(c.Config.Cmd??[]),c.Config.Labels?.['com.docker.compose.service']??''].join(' ');return /paper.*worker/i.test(text)&&!roles.some(r=>'/'+r.container===c.Name);}
const keys=['PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED','PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED'];
export function checkPaperOverlay(s,image){return s.image===image&&s.restart==='no'&&s.profiles?.includes('paper-disabled')&&keys.every(k=>s.environment?.[k]==='false')&&JSON.stringify(s.entrypoint)===JSON.stringify(['node','-e','process.exit(0)'])&&Array.isArray(s.command)&&s.command.length===0;}
