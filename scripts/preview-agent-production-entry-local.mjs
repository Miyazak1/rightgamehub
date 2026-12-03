import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
const args=process.argv.slice(2),root=path.resolve(import.meta.dirname,'..');
if(args.length!==6||args[0]!=='--lab-dir'||args[2]!=='--out-dir'||args[4]!=='--dependencies-worktree')throw Error('EXPLICIT_FORMAL_UI_ARGUMENTS_REQUIRED');
const dir=path.resolve(args[1]),out=path.resolve(args[3]),deps=path.resolve(args[5]),lab=JSON.parse(fs.readFileSync(path.join(dir,'lab.json'))),s=JSON.parse(fs.readFileSync(path.join(dir,'private/production-entry.private.json')));
if(lab.schemaVersion!=='local-production-entry-lab-v1'||lab.id!==s.id||new URL(lab.apiUrl).hostname!=='127.0.0.1'||fs.existsSync(out))throw Error('LOCAL_FORMAL_UI_REQUIRED');
fs.mkdirSync(out,{recursive:true});const requireRoot=createRequire(path.join(deps,'package.json')),requireUI=createRequire(path.join(deps,'packages/platform-client/package.json')),{build}=requireRoot('esbuild');
const sources=['tests/browser/agent-production-entry-harness.jsx','packages/platform-client/src/AgentMemoryManager.jsx','packages/platform-client/src/AgentMemoryManager.css','packages/platform-api-client/src/agent-memory.mjs'],hashes=()=>Object.fromEntries(sources.map(f=>[f,createHash('sha256').update(fs.readFileSync(path.join(root,f))).digest('hex')])),before=hashes();
await build({absWorkingDir:root,entryPoints:[sources[0]],bundle:true,format:'esm',target:'es2022',outfile:path.join(out,'preview.js'),alias:{react:requireUI.resolve('react'),'react-dom/client':requireUI.resolve('react-dom/client')},define:{'process.env.NODE_ENV':'"development"'},logLevel:'silent'});
fs.writeFileSync(path.join(out,'index.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>正式入口本地验收</title><link rel="stylesheet" href="/preview.css"><div id="root"></div><script type="module" src="/preview.js"></script></html>');
if(JSON.stringify(before)!==JSON.stringify(hashes()))throw Error('FORMAL_UI_SOURCE_CHANGED');
fs.writeFileSync(path.join(out,'build-acceptance.json'),JSON.stringify({result:'FORMAL_MEMORY_UI_BUILT',sourceSha256:before,realAuthenticatedBackend:true,syntheticAccounts:true,onlineTouched:false},null,2));
const server=http.createServer(async(req,res)=>{
 try{
  res.setHeader('Cache-Control','no-store');
  if(req.url==='/fixture.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({agentId:lab.agentId,anchorId:lab.anchorId,users:{user:s.userId,other:s.otherId,operator:s.ownerId}}));return;}
  if(req.url.startsWith('/v1/me/agent/memory')){
   const token={user:s.userToken,other:s.otherToken,operator:s.ownerToken}[req.headers['x-local-fixture-role']];if(!token){res.writeHead(401).end();return;}
   const chunks=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>12000){res.writeHead(413).end();return;}chunks.push(chunk);}
   const upstream=await fetch(lab.apiUrl+req.url,{method:req.method,redirect:'error',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:chunks.length?Buffer.concat(chunks):undefined,signal:AbortSignal.timeout(12000)});
   res.writeHead(upstream.status,{'content-type':'application/json'});res.end(await upstream.text());return;
  }
  const name=({'/':'index.html','/preview.js':'preview.js','/preview.css':'preview.css'})[req.url];if(!name){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html; charset=utf-8');res.end(fs.readFileSync(path.join(out,name)));
 }catch{res.writeHead(503,{'content-type':'application/json'}).end('{"error":{"code":"LOCAL_FORMAL_PROXY_FAILED"}}');}
});
server.listen(0,'127.0.0.1',()=>{const record={url:'http://127.0.0.1:'+server.address().port,labId:lab.id,outputDirectory:out};fs.writeFileSync(path.join(out,'observer.json'),JSON.stringify(record,null,2));console.log(JSON.stringify({result:'FORMAL_UI_READY',...record}));});
