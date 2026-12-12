import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const args=process.argv.slice(2),root=path.resolve(import.meta.dirname,'..');
if(args.length!==4||args[0]!=='--out-dir'||args[2]!=='--dependencies-worktree')throw Error('EXPLICIT_OUTPUT_AND_EXISTING_DEPENDENCIES_REQUIRED');
const out=path.resolve(args[1]),deps=path.resolve(args[3]);
if(fs.existsSync(out))throw Error('FRESH_OUTPUT_REQUIRED');
const ui=createRequire(path.join(deps,'packages/platform-client/package.json'));
const version=JSON.parse(fs.readFileSync(path.join(root,'package.json'))).devDependencies.esbuild;
const {build}=createRequire(path.join(deps,'node_modules/.pnpm/esbuild@'+version+'/node_modules/esbuild/package.json'))('esbuild');
const entries=['packages/platform-client/src/App.jsx','packages/platform-client/src/AgentAdmin.jsx','packages/platform-client/src/PlatformAssistant.jsx'];
const files=['packages/platform-client/src/AgentMemoryManager.jsx','tests/browser/agent-memory-recovery-harness.jsx','scripts/verify-agent-memory-recovery-local.mjs',...entries];
const hashes=()=>Object.fromEntries(files.map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')])),before=hashes();
fs.mkdirSync(out,{recursive:true});
await build({absWorkingDir:root,entryPoints:[files[1]],bundle:true,outfile:path.join(out,'fixture.js'),alias:{react:ui.resolve('react'),'react-dom/client':ui.resolve('react-dom/client')},define:{'process.env.NODE_ENV':'"development"'},logLevel:'silent'});
// Compile real client entry graphs with existing bare dependencies external;
// this checks integration/syntax, not a Vite production build or a live API.
const entryBuild=await build({absWorkingDir:root,entryPoints:entries,bundle:true,packages:'external',outdir:path.join(out,'client-entry-check'),loader:{'.png':'file','.svg':'file','.jpg':'file','.woff2':'file','.woff':'file','.ttf':'file','.webp':'file'},metafile:true,logLevel:'silent'});
assert(Object.keys(entryBuild.metafile.inputs).some(f=>f.replaceAll('\\','/').endsWith(files[0])));
fs.writeFileSync(path.join(out,'client-entry-metafile.json'),JSON.stringify(entryBuild.metafile,null,2)+'\n');
const server=http.createServer((req,res)=>{const name=({'/fixture.js':'fixture.js','/fixture.css':'fixture.css'})[new URL(req.url,'http://127.0.0.1').pathname];res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',name?.endsWith('.js')?'text/javascript':name?'text/css':'text/html; charset=utf-8');res.end(name?fs.readFileSync(path.join(out,name)):'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const edge=process.env.GAMEHUB_EDGE_EXECUTABLE??'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',profile=path.join(out,'edge-profile');
const child=spawn(edge,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),checks=[],pageErrors=[];let socket,send;
try{
 let port;for(let i=0;i<150;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break;}catch{await sleep(100);}}
 if(!port)throw Error('OWN_BROWSER_NOT_READY');
 const tabs=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 socket=new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
 let serial=0;const pending=new Map();
 socket.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.method==='Runtime.exceptionThrown')pageErrors.push(m.params.exceptionDetails.text);if(m.id){const p=pending.get(m.id);if(!p)return;pending.delete(m.id);clearTimeout(p.timer);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}});
 send=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('BROWSER_COMMAND_TIMEOUT:'+method));},10000);pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async expression=>{for(let i=0;i<100;i++){if(await evaluate(expression))return;await sleep(50);}throw Error('UI_CONDITION_TIMEOUT:'+expression);};
 const click=async text=>evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent===${JSON.stringify(text)});if(!b||b.disabled)throw Error('button unavailable: '+${JSON.stringify(text)});b.click();})()`);
 const input=async value=>{await evaluate(`(()=>{const t=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,${JSON.stringify(value)});t.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait('!document.querySelector("textarea").disabled');};
 const snapshot=()=>evaluate('memoryRecovery.snapshot()');
 const idle=()=>wait('document.querySelector(".agent-memory-manager")?.getAttribute("aria-busy")==="false"');
 async function open(mode,operation='propose'){
  await send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/?mode='+mode+'&operation='+operation});
  await wait('!!document.querySelector("textarea")');await idle();
 }
 async function act(operation){
  if(operation==='propose'||operation==='correct'){
   if(operation==='correct')await click('更正');
   await input(operation==='correct'?'也喜欢详细回答':'我喜欢简短回答');await click('保存待确认偏好');
  }else if(operation==='confirm')await click('确认使用此偏好');
  else{await click(operation==='revoke'?'撤回':'停止召回');await click('确认操作');}
  await idle();
 }
 await send('Runtime.enable');
 // Every mutation shares the same recovery path, including revision changes.
 for(const operation of ['propose','correct','confirm','revoke','forget'])for(const mode of ['lost','refresh']){
  await open(mode,operation);await act(operation);
  let s=await snapshot();assert.equal(s.commands.length,1);assert.equal(s.stores['甲'].length,1);
  assert(await evaluate('document.querySelector("textarea").disabled'));
  assert(await evaluate('[...document.querySelectorAll(".memory-actions button")].filter(b=>b.textContent!=="查看来源与操作记录").every(b=>b.disabled)'));
  if(mode==='lost'){
   await click('刷新');await idle(); // Reading must not unlock the unresolved write.
   assert(await evaluate('document.querySelector("textarea").disabled'));
   await click('核对上次操作');
  }else await click('刷新已保存的结果');
  await idle();s=await snapshot();
  assert.equal(s.commands.length,mode==='lost'?2:1);assert.equal(s.stores['甲'].length,1);
  assert.equal(s.stores['甲'][0].revision,operation==='propose'?1:2);
  if(mode==='lost')assert.deepEqual(s.commands[0],s.commands[1]);
  assert.equal(await evaluate('document.querySelector("textarea").disabled'),false);
  assert.equal(await evaluate('document.querySelector("[role=alert]")?.textContent??""'),'');
  if(['propose','correct'].includes(operation))assert.equal(await evaluate('document.querySelector("textarea").value'),'');
  checks.push({operation,mode,postAttempts:s.commands.length,effects:1,reconciled:true});
 }
 await open('lost-twice');await act('propose');await click('核对上次操作');await idle();await click('核对上次操作');await idle();
 let s=await snapshot();assert.equal(s.commands.length,3);assert(s.commands.every(c=>JSON.stringify(c)===JSON.stringify(s.commands[0])));assert.equal(s.stores['甲'].length,1);checks.push({case:'repeated-lost-ack',effects:1});
 for(const mode of ['network','not-dispatched']){
  await open(mode);await act('propose');s=await snapshot();assert.equal(s.stores['甲'].length,mode==='network'?1:0);
  await click('核对上次操作');await idle();s=await snapshot();assert.equal(s.stores['甲'].length,1);assert.deepEqual(s.commands[0],s.commands[1]);checks.push({case:mode,effects:1});
 }
 await open('refresh');await act('propose');await click('刷新');await idle();s=await snapshot();assert.equal(s.commands.length,1);assert.equal(await evaluate('document.querySelector("textarea").disabled'),false);checks.push({case:'header-refresh-after-ack',postAttempts:1});
 await open('denied-recheck');await act('propose');await click('核对上次操作');await idle();
 assert(await evaluate('document.querySelector("textarea").disabled'));s=await snapshot();assert.deepEqual(s.commands[0],s.commands[1]);checks.push({case:'recheck-denied-remains-unresolved',newWritesBlocked:true});
 await open('reject');await act('propose');s=await snapshot();assert.equal(s.stores['甲'].length,0);assert.equal(await evaluate('document.querySelector("textarea").disabled'),false);
 await click('保存待确认偏好');await idle();s=await snapshot();assert.equal(s.stores['甲'].length,1);assert.notEqual(s.commands[0].command.requestId,s.commands[1].command.requestId);checks.push({case:'known-rejection-allows-new-command',effects:1});
 await open('lost');await input('我喜欢简短回答');
 await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent==='保存待确认偏好');b.click();b.click();})()`);await idle();s=await snapshot();assert.equal(s.commands.length,1);checks.push({case:'rapid-double-click',postAttempts:1});
 await open('identity');await input('我喜欢简短回答');await click('保存待确认偏好');
 await evaluate(`(()=>{const s=document.querySelector('select');s.value='乙';s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await wait('document.querySelector("blockquote")?.textContent==="乙的独立消息"');await sleep(350);await idle();s=await snapshot();
 assert.equal(s.commands.length,1);assert.equal(s.commands[0].owner,'甲');assert.equal(s.stores['乙'].length,0);assert.equal(await evaluate('document.querySelector("textarea").value'),'');assert.equal(await evaluate('document.querySelector("[role=alert]")?.textContent??""'),'');checks.push({case:'identity-change-discards-stale-ui',noCrossScopeReplay:true});
 await open('lost');await act('propose');const shot=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,'unconfirmed-operation.png'),Buffer.from(shot.data,'base64'));
 assert.deepEqual(pageErrors,[]);assert.deepEqual(hashes(),before);
 const acceptance={result:'MEMORY_MANAGEMENT_WRITE_RECOVERY_UI_ACCEPTED',checks,scenarios:checks.length,realComponent:true,apiFixture:true,clientEntriesCompiled:entries.length,barePackageImportsExternal:true,fullProductionWebBuild:false,realDatabaseRetested:false,pageErrors,sourceSha256:before,realModelCalls:0,onlineTouched:false,existingServicesChanged:false,oldTasksRetried:false};
 fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(acceptance,null,2)+'\n');console.log(JSON.stringify(acceptance));
}finally{if(socket?.readyState===WebSocket.OPEN&&send)await send('Browser.close').catch(()=>{});socket?.close();if(child.exitCode===null)child.kill();server.closeAllConnections();await new Promise(r=>server.close(r));}
