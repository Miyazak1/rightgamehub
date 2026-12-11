// Synthetic subprocess backend for the standalone entry-plan CLIs. No Docker
// socket, application, provider, group or production database is contacted.
const fs=require('node:fs'),assert=require('node:assert/strict'),root=process.env.PUBLIC_ENTRY_REVIEW_FIXTURE,state=JSON.parse(fs.readFileSync(root+'/fixture.json')),args=process.argv.slice(2),emit=v=>process.stdout.write(typeof v==='string'?v:JSON.stringify(v));
fs.appendFileSync(root+'/operations.jsonl',JSON.stringify(args)+'\n');
if(args[0]==='inspect'){assert(args.length===2&&state.containers[args[1]]);emit([state.containers[args[1]]]);}
else if(args[0]==='image'&&args[1]==='inspect'){assert(/^sha256:[a-f0-9]{64}$/.test(args[2]));emit([{Id:args[2],Config:{Env:[]}}]);}
else if(args[0]==='compose'){
 if(args.slice(-3).join(' ')==='config --format json'){
  if(state.shared){assert.equal(process.env.AGENT_DOWNLOADS_DIR,state.downloads[0]);assert.equal(process.env.DESKTOP_DOWNLOADS_DIR,state.downloads[1]);for(const [k,v]of Object.entries(state.environments.api))assert.equal(process.env['MOOYU_CUTOVER_API_'+k],v);assert.equal(process.cwd(),root);}
  emit(state.model);
 }else {assert(state.shared&&state.allowReviewedAction);assert.deepEqual(args.slice(-4),['stop','--timeout','60','api']);emit('');}
}else if(args[0]==='exec'){
 assert(args.includes('PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=8000 -c lock_timeout=1000'));assert(args.includes('psql'));const sql=args.at(-1);assert(/^SELECT\b/.test(sql)&&!sql.includes(';'));
 if(sql.includes('to_regclass'))emit('1');else if(sql.includes('FROM schema_migrations'))emit(state.migrations);else if(sql.includes("'retained'"))emit({total:178,retained:178});else if(sql.startsWith('SELECT count(*)'))emit(state.active?'1':'0');else if(sql.includes('md5('))emit(state.guardChanged?'changed':'unchanged');else throw Error('UNEXPECTED_FIXTURE_QUERY');
}else throw Error('NON_REVIEW_FIXTURE_OPERATION_REFUSED');
