import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';
import {publicWebReadinessEndpoint,assertPublicReleaseProcessCommands,verifyPublicReleaseRoleReady} from '../../scripts/agent-public-release-readiness.mjs';
const web=()=>({role:'web',environment:{APP_DOMAIN:'example.invalid'},ports:[{target:'443/tcp',hostIp:'0.0.0.0',hostPort:'443'},{target:'443/tcp',hostIp:'::',hostPort:'443'}]});
const processPlan=()=>({review:{roles:[]},profiles:{api:{config:{Cmd:['node','apps/api/src/server.mjs']}},executor:{config:{Cmd:['node','apps/api/src/agent-interaction-worker-cli.mjs']}},qq:{config:{Cmd:['node','apps/qq-channel/src/cli.mjs','/config/config.json','--run']},environment:{QQ_ADMIN_ENABLED:'true',QQ_AGENT_INTERACTIONS_ENABLED:'true'}},web:web()}});
test('Web probe uses only an existing binding and retains HTTPS peer identity; injected paths and ambiguous bindings are refused',()=>{
 assert.deepEqual(publicWebReadinessEndpoint(web()),{protocol:'https:',host:'127.0.0.1',port:443,serverName:'example.invalid',hostHeader:'example.invalid',targetPort:443,path:'/'});
 for(const mutate of [p=>p.environment.APP_DOMAIN='https://user:secret@example.invalid',p=>p.environment.APP_DOMAIN='https://example.invalid/redirect',p=>p.ports.push({target:'443/tcp',hostIp:'127.0.0.1',hostPort:'8443'}),p=>p.ports=[]]){const p=web();mutate(p);assert.throws(()=>publicWebReadinessEndpoint(p),/PUBLIC_RELEASE_WEB_/);}
});
test('actual default process commands are required before execution; arbitrary shell wrappers and unmanaged QQ cannot pass',()=>{
 assertPublicReleaseProcessCommands(processPlan());
 for(const mutate of [p=>p.profiles.api.config.Cmd=['sh','-c','node app.mjs'],p=>p.profiles.executor.config.Cmd=['node','fixture'],p=>p.profiles.qq.environment.QQ_ADMIN_ENABLED='false',p=>p.profiles.qq.config.Cmd[2]='relative/config.json']){const p=processPlan();mutate(p);assert.throws(()=>assertPublicReleaseProcessCommands(p),/PUBLIC_RELEASE_/);}
});
test('Web readiness requires the exact bytes served by the running process, not a generic 200 or a substituted page',async()=>{
 let body='<!doctype html><title>retained</title>';const server=http.createServer((q,r)=>{r.writeHead(200);r.end(body);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const container={Id:'a'.repeat(64),RestartCount:0,State:{Running:true,StartedAt:'2026-12-07T00:00:00Z'}},plan={profiles:{web:{role:'web',environment:{APP_DOMAIN:'http://localhost:8080'},ports:[{target:'8080/tcp',hostIp:'127.0.0.1',hostPort:String(server.address().port)}]}}},calls=[],run=args=>{calls.push(args);if(args[0]==='inspect')return JSON.stringify([container]);if(args[0]==='exec')return Buffer.from('<!doctype html><title>retained</title>');assert.fail('non-read operation');};
 try{assert.equal((await verifyPublicReleaseRoleReady({role:'web',container,plan,run,timeoutMilliseconds:1000})).ready,true);body='<html>other process</html>';await assert.rejects(verifyPublicReleaseRoleReady({role:'web',container,plan,run,timeoutMilliseconds:1000}),/ROLE_NOT_READY/);assert(calls.every(c=>['inspect','exec'].includes(c[0])));}finally{await new Promise(resolve=>server.close(resolve));}
});
test('consumer proof rejects a stale or non-PID-one log; changed process identity fails immediately',async()=>{
 const container={Id:'b'.repeat(64),RestartCount:0,State:{Running:true,StartedAt:'2026-12-07T00:00:00Z'}},event={service:'agent-interactions',event:'consumer-started',pid:1,at:'2026-12-07T00:00:01Z',startupWindowClear:true,oldTasksRetried:false};let current=container,logs=JSON.stringify(event),calls=0;const run=args=>{calls++;return args[0]==='inspect'?JSON.stringify([current]):logs;};
 assert.equal((await verifyPublicReleaseRoleReady({role:'executor',container,plan:{},run,timeoutMilliseconds:1000})).ready,true);
 logs=JSON.stringify({...event,pid:2,at:'2026-12-06T00:00:00Z'});await assert.rejects(verifyPublicReleaseRoleReady({role:'executor',container,plan:{},run,timeoutMilliseconds:1000}),/ROLE_NOT_READY/);
 current={...container,RestartCount:1};const before=calls;await assert.rejects(verifyPublicReleaseRoleReady({role:'executor',container,plan:{},run,timeoutMilliseconds:1000}),/PROCESS_CHANGED/);assert.equal(calls,before+1);
});
