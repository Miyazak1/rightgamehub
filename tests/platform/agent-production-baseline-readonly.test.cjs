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
