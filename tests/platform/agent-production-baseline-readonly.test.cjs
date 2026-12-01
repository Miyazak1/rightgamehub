const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {DB_CODE,summarize,fileSummary,collect}=require('../../scripts/agent-production-baseline-readonly.cjs');
const fixture=secret=>({Name:'/gamehub-production-api-1',Id:'id',Image:'image',Config:{Env:['DEEPSEEK_API_KEY='+secret,'DATABASE_URL=postgres://user:'+secret+'@postgres/app','AGENT_UNIFIED_ARCHITECTURE_MODE=legacy'],Labels:{}},State:{Running:false},Mounts:[]});
test('baseline metadata and old-lock summaries exclude raw credentials and private record content',()=>{
 const secret='private-fixture-value-not-for-output',c=summarize(fixture(secret));assert(!JSON.stringify(c).includes(secret));assert.equal(c.flags.AGENT_UNIFIED_ARCHITECTURE_MODE,'legacy');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'baseline-unit-')),file=path.join(dir,'state.private.json');fs.writeFileSync(file,JSON.stringify({executionLocked:true,password:secret}));const value=fileSummary(file);assert.equal(value.executionLocked,true);assert(!JSON.stringify(value).includes(secret));
});
test('baseline inventory only inspects selected containers and never invokes mutation or login',()=>{
 const calls=[],run=args=>{calls.push(args);if(args[0]==='ps')return'gamehub-production-api-1\nunrelated-container\n';if(args[0]==='inspect')return JSON.stringify([fixture('secret')]);assert.fail('Unexpected operation');};
 const value=collect({run,backupRoot:path.join(os.tmpdir(),'missing-baseline-'+Date.now())});assert.equal(calls.length,2);assert.equal(value.readOnly,true);assert.equal(value.crossDatabaseAtomic,false);for(const key of['servicesRestarted','oldTasksRetried','configurationWritten','qqLoginOrQRRequested','rawMessagesOrCredentialsPrinted'])assert.equal(value[key],false);new vm.Script(DB_CODE);
});
test('database templates load pg from the selected role package and preserve read-only transactions',async()=>{
 for(const role of['api','qq']){
  let packagePath,options;const queries=[],output=[];
  class Pool{constructor(value){options=value;}async connect(){return{query:async sql=>{queries.push(sql);return{rows:sql.startsWith("SELECT current_setting")?[{read_only:'on',database:'fixture'}]:sql.startsWith('SELECT to_regclass')?[{present:false}]:[]};},release(){}};}async end(){}}
  const requireMock=name=>name==='node:module'?{createRequire:p=>{packagePath=p;return key=>{assert.equal(key,'pg');return{Pool};};}}:name==='node:fs'?{readFileSync(){throw Error('NO_SOURCE_FIXTURE');}}:require(name);
  await new vm.Script(DB_CODE).runInNewContext({require:requireMock,process:{argv:['node',role],env:{DATABASE_URL:'postgresql://api-fixture',QQ_DATABASE_URL:'postgresql://qq-fixture'}},console:{log:value=>output.push(JSON.parse(value))}});
  assert.equal(packagePath,role==='qq'?'/app/apps/qq-channel/package.json':'/app/apps/api/package.json');assert.equal(options.connectionString,'postgresql://'+role+'-fixture');assert(options.options.includes('default_transaction_read_only=on'));assert(queries.includes('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'));assert(queries.includes('ROLLBACK'));assert.equal(output[0].results.transaction[0].read_only,'on');assert.equal(output[0].errors.length,0);
 }
});
