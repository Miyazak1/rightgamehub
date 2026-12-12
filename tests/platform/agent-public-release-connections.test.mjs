import test from 'node:test';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {containerReceipt,environment} from '../../scripts/agent-public-release-common.mjs';
import {releaseConnectionOptions,openPublicReleaseConnections} from '../../scripts/agent-public-release-connections.mjs';
import {loadPublicReleaseDriver} from '../../scripts/agent-public-release-driver.mjs';
const {Client}=process.env.PUBLIC_RELEASE_DRIVER_MANIFEST?loadPublicReleaseDriver(process.env.PUBLIC_RELEASE_DRIVER_MANIFEST):createRequire(new URL('../../apps/api/package.json',import.meta.url))('pg');
function fixture({ssl=false}={}){
 const containers=[],review={schemaVersion:'agent-public-release-review-v1',executionLocked:true,roles:[],protectedContainers:[],writers:[],databaseBindings:{}},password='retained:reference@value';
 const container=(name,index,ip,env=[],aliases=[])=>{const c={Id:index.toString(16).padStart(64,'0'),Name:'/'+name,Image:'sha256:'+'a'.repeat(64),Config:{Env:env,Labels:{},Cmd:['fixture']},HostConfig:{},Mounts:[],State:{Running:true,Paused:false,StartedAt:'2026-01-01T00:00:00Z'},RestartCount:0,NetworkSettings:{Networks:{private:{NetworkID:'retained-network',IPAddress:ip,Aliases:[name,...aliases]}},Ports:{'5432/tcp':[{HostIp:'127.0.0.1',HostPort:String(55000+index)}]}}};containers.push(c);return c;};
 for(const [i,role]of ['api','qq'].entries()){
  const alias='db-'+role,db=container('database-'+role,i+1,'172.25.0.'+(i+2),[],[alias]),key=role==='api'?'DATABASE_URL':'QQ_DATABASE_URL',name='source_'+role,uri='postgresql://fixture:'+encodeURIComponent(password)+'@'+alias+'/'+name+(ssl?'?sslmode=verify-full':'');
  const app=container('source-'+role,i+10,'172.25.0.'+(i+10),[key+'='+uri]);review.roles.push({role,original:containerReceipt(app),environment:{...environment(app)}});review.writers.push(containerReceipt(app));review.protectedContainers.push(containerReceipt(db));review.databaseBindings[role]={container:db.Name.slice(1),id:db.Id,network:'private',host:alias,port:5432,database:name,user:'fixture'};
 }
 return {review,containers,driver:{Client},password};
}
test('existing credentials and TLS peer names remain bound to the reviewed database network',()=>{
 for(const ssl of [false,true]){const f=fixture({ssl}),p=releaseConnectionOptions({...f,role:'api'});assert.equal(p.options.host,'172.25.0.2');assert.equal(p.options.port,5432);assert.equal(p.options.password(),f.password);assert.equal(p.source.password,f.password);assert.equal(p.options.user,'fixture');assert.equal(p.options.database,'source_api');assert(p.options.options.endsWith('-c default_transaction_read_only=on -c statement_timeout=30000 -c lock_timeout=5000'));assert(!JSON.stringify(p.identity).includes(f.password));if(ssl){assert.equal(p.options.ssl.servername,'db-api');assert.notEqual(p.options.ssl.rejectUnauthorized,false);}else assert.equal(p.options.ssl,false);}
});
test('loopback selection requires one already published local binding and cannot broaden exposure',()=>{
 const f=fixture(),p=releaseConnectionOptions({...f,role:'qq',transport:'loopback-published'});assert.equal(p.options.host,'127.0.0.1');assert.equal(p.options.port,55002);
 for(const mutate of [db=>db.NetworkSettings.Ports['5432/tcp'][0].HostIp='0.0.0.0',db=>db.NetworkSettings.Ports['5432/tcp'].push({HostIp:'127.0.0.1',HostPort:'55444'}),db=>db.NetworkSettings.Ports={}]){const g=fixture(),db=g.containers[0];mutate(db);g.review.protectedContainers[0]=containerReceipt(db);assert.throws(()=>releaseConnectionOptions({...g,role:'api',transport:'loopback-published'}),/EXISTING_LOOPBACK_BINDING_REQUIRED/);}
});
test('changed credentials, source identity, networks and unreviewed selectors fail before opening a pool',()=>{
 for(const mutate of [f=>f.containers[1].Config.Env.push('PGPASSWORD=unreviewed'),f=>f.containers[0].Image='sha256:'+'b'.repeat(64),f=>f.review.databaseBindings.api.host='different',f=>f.review.roles[0].environment.DATABASE_URL='unreviewed',f=>f.review.databaseBindings.api.network='other',f=>{f.containers[1].NetworkSettings.Networks.private.NetworkID='other';f.review.roles[0].original=containerReceipt(f.containers[1]);}]){const f=fixture();mutate(f);assert.throws(()=>releaseConnectionOptions({...f,role:'api'}),/PUBLIC_RELEASE_CONNECTION_/);}
 assert.throws(()=>releaseConnectionOptions({...fixture(),role:'api',transport:'unreviewed'}),/CONNECTION_SCOPE_REQUIRED/);
});
test('a wrong live server or principal closes both pools without fallback or retry',async()=>{
 for(const bad of ['address','user','database','readonly']){
  const f=fixture(),opened=[],driver={Client,Pool:class{constructor(options){this.options=options;this.closed=false;opened.push(this);}async query(){const role=this.options.application_name.endsWith('api')?'api':'qq';return {rows:[{database:role==='qq'&&bad==='database'?'wrong':'source_'+role,username:role==='qq'&&bad==='user'?'wrong':'fixture',server_address:role==='qq'&&bad==='address'?'172.25.0.9':'172.25.0.'+(role==='api'?2:3),server_port:5432,client_address:'172.25.0.1',readonly:role==='qq'&&bad==='readonly'?'off':'on'}]};}async end(){this.closed=true;}}};
  await assert.rejects(openPublicReleaseConnections({...f,driver}),/LIVE_DATABASE_BINDING_MISMATCH/);assert.equal(opened.length,2);assert(opened.every(p=>p.closed));
 }
});
