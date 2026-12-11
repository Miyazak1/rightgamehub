// Full release Web bundle + real isolated runtime. No API response interception.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash,randomUUID} from 'node:crypto';

const [labDirectory,distDirectory,outputDirectory,playwrightDirectory]=process.argv.slice(2).map(p=>path.resolve(p));
const lab=JSON.parse(fs.readFileSync(path.join(labDirectory,'lab.json'),'utf8'));
if(lab.schemaVersion!=='local-production-entry-lab-v1'||!(lab.sourceMounted===true||lab.sourceMounted===false&&lab.packagedSources===true&&/^sha256:[a-f0-9]{64}$/.test(lab.image))||lab.onlineTouched!==false||!/^http:\/\/127\.0\.0\.1:\d+$/.test(lab.apiUrl)||!/^right-formal-[a-f0-9]{12}-api$/.test(lab.containers.api)||fs.existsSync(outputDirectory))throw Error('FRESH_ISOLATED_FULL_APP_CHECK_REQUIRED');
const credentials=JSON.parse(fs.readFileSync(path.join(labDirectory,'private/production-entry.private.json'),'utf8'));
assert.equal(credentials.id,lab.id);
const {chromium}=createRequire(path.join(playwrightDirectory,'package.json'))('playwright');
fs.mkdirSync(outputDirectory,{recursive:true});
const errors=[],responses=[],checks={},sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const topicTitle='完整应用联测-'+randomUUID().slice(0,8),renamedTitle=topicTitle+'已更名';
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://127.0.0.1');
  if(url.pathname.startsWith('/v1/')){
   const chunks=[];for await(const part of req)chunks.push(part);
   const upstream=await fetch(lab.apiUrl+url.pathname+url.search,{method:req.method,headers:{...(req.headers.authorization?{authorization:req.headers.authorization}:{}),...(req.headers['content-type']?{'content-type':req.headers['content-type']}:{})},...(chunks.length?{body:Buffer.concat(chunks)}:{}),signal:AbortSignal.timeout(15000)});
   res.writeHead(upstream.status,{'content-type':upstream.headers.get('content-type')??'application/json','cache-control':'no-store'});res.end(Buffer.from(await upstream.arrayBuffer()));return;
  }
  const relative=decodeURIComponent(url.pathname).replace(/^\/+/,''),candidate=path.resolve(distDirectory,relative);
  if(!candidate.startsWith(distDirectory+path.sep)&&candidate!==distDirectory){res.writeHead(403).end();return;}
  const file=fs.existsSync(candidate)&&fs.statSync(candidate).isFile()?candidate:path.join(distDirectory,'index.html');
  const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
  res.writeHead(200,{'content-type':types[path.extname(file)]??'application/octet-stream','cache-control':'no-store'});fs.createReadStream(file).pipe(res);
 }catch{res.writeHead(502,{'content-type':'application/json'}).end(JSON.stringify({error:{code:'LOCAL_PROXY_FAILED'}}));}
});
let browser,page;
try{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const artifactProof=path.join(distDirectory,'acceptance.json');if(fs.existsSync(artifactProof)){const built=JSON.parse(fs.readFileSync(artifactProof));assert.equal(built.result,'PUBLIC_WEB_FROZEN_DEPENDENCIES_AND_ASSETS_BUILT');const files=[...built.staticFiles,...built.fontFiles.map(f=>({path:f.path??'assets/public-release/fonts/'+f.name,sha256:f.sha256})),...built.licenseFiles,{path:'assets/public-release/fonts/LICENSE.txt',sha256:built.fontLicenseSha256}];for(let offset=0;offset<files.length;offset+=8)await Promise.all(files.slice(offset,offset+8).map(async file=>{const response=await fetch(origin+'/'+file.path);assert.equal(response.status,200,file.path);assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),file.sha256,file.path);}));checks.publicArtifactsDeliveredOverHttp={files:files.length,fonts:built.fontFiles.length,staticFiles:built.staticFiles.length,licenseFiles:built.licenseFiles.length+1};}
 const conversationId=randomUUID(),newSource=await fetch(lab.apiUrl+'/v1/me/assistant/messages',{method:'POST',headers:{authorization:'Bearer '+credentials.userToken,'content-type':'application/json'},body:JSON.stringify({requestId:randomUUID(),conversationId,message:'记忆 设置：我希望回答简短，也希望回答详细'})});
 assert.equal(newSource.status,200);const sourceId=(await newSource.json()).data.interaction.id;let source;
 for(let i=0;i<80;i++){const r=await fetch(lab.apiUrl+'/v1/me/agent/interactions/'+sourceId,{headers:{authorization:'Bearer '+credentials.userToken}});assert.equal(r.status,200);source=(await r.json()).data;if(source.state==='completed')break;await new Promise(resolve=>setTimeout(resolve,250));}assert.equal(source.state,'completed');
 browser=await chromium.launch({headless:true,channel:process.env.GAMEHUB_BROWSER_CHANNEL??'msedge'});
 const context=await browser.newContext({viewport:{width:1280,height:1000},locale:'zh-CN'});
 // Newly generated disposable lab credentials only; no real account/session is read.
 await context.addInitScript(({token,owner,conversationId,source})=>{if(!sessionStorage.getItem('qa.initialized')){sessionStorage.setItem('gamehub.browser.credentials.v1',JSON.stringify({accessToken:token,refreshToken:''}));sessionStorage.setItem('mooyu.assistant.v1:'+owner,JSON.stringify({conversationId,open:true,messages:[{id:source.id+':reply',role:'assistant',content:source.reply,status:'sent',interaction:{id:source.id,state:source.state},request:{content:'记忆 设置：我希望回答简短，也希望回答详细'}}]}));sessionStorage.setItem('qa.initialized','1');}},{token:credentials.userToken,owner:credentials.userId,conversationId,source});
 page=await context.newPage();page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 page.on('response',r=>{const u=new URL(r.url());if(/^\/v1\/(?:auth\/session|me\/agent\/(?:sessions|memory|conversation-projection)|me\/assistant)/.test(u.pathname))responses.push({path:u.pathname,status:r.status(),method:r.request().method()});});
 await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/v1/me/assistant/capabilities'&&r.status()===200),page.goto(origin)]);
 const assistant=page.getByRole('complementary',{name:'墨鱼助手',exact:true});
 const anchor=source.id;checks.restoredExistingAuthorizedConversation=true;
 await assistant.getByText(/偏好待确认：我希望回答简短/).waitFor();
 checks.realSessionBootstrap=responses.some(r=>r.path==='/v1/auth/session'&&r.status===200);
 assert(checks.realSessionBootstrap);
 await assistant.getByRole('button',{name:'管理当前会话记忆',exact:true}).click();
 const memory=assistant.getByRole('region',{name:'统一记忆管理',exact:true});
 await memory.getByRole('button',{name:'确认使用此偏好',exact:true}).click();
 await memory.getByText('个人偏好 · 已确认',{exact:true}).waitFor();
 await memory.getByRole('button',{name:'查看来源与操作记录',exact:true}).click();
 await memory.getByText('来源追溯与操作记录',{exact:true}).waitFor();
 checks.preferenceConfirmedAndTraceable=true;
 await memory.screenshot({path:path.join(outputDirectory,'full-app-memory-desktop.png')});
 await memory.getByRole('button',{name:'撤回',exact:true}).click();
 await memory.getByRole('alertdialog').getByRole('button',{name:'确认操作',exact:true}).click();
 await memory.getByText('个人偏好 · 已撤回',{exact:true}).waitFor();checks.preferenceRevoked=true;
 await memory.getByRole('button',{name:'关闭',exact:true}).click();
 await assistant.getByRole('button',{name:'管理共享话题与会话摘要',exact:true}).click();
 const sessions=assistant.getByRole('region',{name:'共享话题与会话摘要',exact:true});
 await sessions.getByLabel('新话题名称',{exact:true}).fill(topicTitle);
 await sessions.getByRole('button',{name:'创建并加入话题',exact:true}).click();
 await sessions.getByText(topicTitle,{exact:true}).waitFor();checks.topicCreated=true;
 await sessions.locator('li').filter({has:page.getByText(topicTitle,{exact:true})}).getByRole('button',{name:'更改名称',exact:true}).click();
 await sessions.getByRole('group',{name:'确认话题操作'}).getByRole('textbox').fill(renamedTitle);
 await sessions.getByRole('button',{name:'确认更名',exact:true}).click();
 await sessions.getByText(renamedTitle,{exact:true}).waitFor();checks.topicRenamed=true;
 await page.reload();await assistant.getByRole('button',{name:'管理共享话题与会话摘要',exact:true}).click();
 await sessions.getByText(renamedTitle,{exact:true}).waitFor();checks.reloadRetainedAnchorAndTopic=true;
 await sessions.screenshot({path:path.join(outputDirectory,'full-app-sessions-desktop.png')});
 await page.setViewportSize({width:390,height:1000});
 assert(await sessions.evaluate(el=>el.getBoundingClientRect().right<=innerWidth&&el.getBoundingClientRect().left>=0));
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await sessions.screenshot({path:path.join(outputDirectory,'full-app-sessions-mobile.png')});checks.mobile390=true;
 const topic=sessions.locator('li').filter({has:page.getByText(renamedTitle,{exact:true})});
 await topic.getByRole('button',{name:'关闭话题',exact:true}).click();await sessions.getByRole('button',{name:'确认关闭',exact:true}).click();
 await topic.getByText(/已关闭 ·/).waitFor();checks.topicClosed=true;
 const other=await browser.newContext({locale:'zh-CN'});await other.addInitScript(token=>sessionStorage.setItem('gamehub.browser.credentials.v1',JSON.stringify({accessToken:token,refreshToken:''})),credentials.otherToken);
 const outsider=await other.newPage();await outsider.goto(origin);
 const isolated=await outsider.evaluate(async id=>{const paths=['/v1/me/agent/sessions?interactionId='+id,'/v1/me/agent/memory/workspace?scope=conversation&interactionId='+id,'/v1/me/agent/conversation-projection?interactionId='+id];const token=JSON.parse(sessionStorage.getItem('gamehub.browser.credentials.v1')).accessToken;return Promise.all(paths.map(async p=>{const r=await fetch(p,{headers:{authorization:'Bearer '+token}});return{path:p.split('?')[0],status:r.status};}));},anchor);
 assert(isolated.every(r=>[403,404].includes(r.status)));checks.otherAccountDenied=isolated;
 const operator=await browser.newContext({viewport:{width:1280,height:1000},locale:'zh-CN'});
 await operator.addInitScript(token=>sessionStorage.setItem('gamehub.browser.credentials.v1',JSON.stringify({accessToken:token,refreshToken:''})),credentials.ownerToken);
 const admin=await operator.newPage();admin.on('pageerror',e=>errors.push(e.message));await admin.goto(origin+'/admin?panel=agents');
 const plugins=admin.getByRole('region',{name:'插件管理',exact:true}),banter=plugins.getByRole('article',{name:'轻松斗嘴',exact:true});
 await banter.getByText('mooyu.banter · v1.0.0',{exact:true}).waitFor();await banter.getByText('已停用',{exact:true}).waitFor();
 await banter.getByText('尚未启用',{exact:true}).waitFor();assert.equal(await banter.getByText('QQ 连接',{exact:true}).count(),0);
 await plugins.getByRole('button',{name:'刷新插件状态',exact:true}).click();await banter.getByText('尚未启用',{exact:true}).waitFor();
 await banter.getByRole('button',{name:'查看 QQ 接入',exact:true}).click();await admin.locator('[id="agent-qq-'+credentials.agentId+'"]').waitFor();
 await plugins.screenshot({path:path.join(outputDirectory,'full-app-d5-plugin-desktop.png')});await admin.setViewportSize({width:390,height:1000});
 assert(await banter.evaluate(el=>el.getBoundingClientRect().left>=0&&el.getBoundingClientRect().right<=innerWidth));await banter.screenshot({path:path.join(outputDirectory,'full-app-d5-plugin-mobile.png')});
 const pluginAccess=await outsider.evaluate(async agentId=>{const token=JSON.parse(sessionStorage.getItem('gamehub.browser.credentials.v1')).accessToken;return(await fetch('/v1/admin/agents/'+agentId+'/plugins',{headers:{authorization:'Bearer '+token}})).status;},credentials.agentId);
 assert.equal(pluginAccess,403);checks.presentationPlugin={defaultDisabled:true,refresh:true,qqNavigation:true,noMisleadingConnection:true,mobile390:true,nonOperatorDenied:pluginAccess};
 await page.setViewportSize({width:1280,height:1000});await page.goto(origin+'/account');
 const fontFaces=await page.evaluate(async()=>{await document.fonts.ready;return(await document.fonts.load('16px KaTeX_Main','A')).length;});assert(fontFaces>0);checks.formulaFontLoadedInBrowser=true;
 const otherAdmin=await browser.newContext();await otherAdmin.addInitScript(token=>sessionStorage.setItem('gamehub.browser.credentials.v1',JSON.stringify({accessToken:token,refreshToken:''})),credentials.otherAdminToken);const unowned=await otherAdmin.newPage();await unowned.goto(origin+'/admin?panel=agents');const denied=await unowned.evaluate(async id=>{const token=JSON.parse(sessionStorage.getItem('gamehub.browser.credentials.v1')).accessToken;return Promise.all(['/plugins','/behavior-profile','/runtime-overview'].map(async suffix=>(await fetch('/v1/admin/agents/'+id+suffix,{headers:{authorization:'Bearer '+token}})).status));},credentials.agentId);assert(denied.every(status=>[403,404].includes(status)));checks.unrelatedAdminDenied=denied;
 await page.getByRole('button',{name:'退出当前设备',exact:true}).click();
 await page.waitForFunction(()=>sessionStorage.getItem('gamehub.browser.credentials.v1')===null);await page.reload();
 assert.equal(await page.evaluate(()=>sessionStorage.getItem('gamehub.browser.credentials.v1')),null);checks.logoutClearedBrowserSession=true;
 assert.deepEqual(errors,[]);
 const result={result:'FULL_APP_REAL_API_MANAGEMENT_ACCEPTED',at:new Date().toISOString(),labId:lab.id,apiImage:lab.image,webIndexSha256:sha(path.join(distDirectory,'index.html')),fullApplication:true,sourceMounted:lab.sourceMounted,packagedSources:lab.packagedSources,sourceOverlays:lab.sourceMounted,apiResponsesMocked:false,checks,managedResponses:responses,pageErrors:errors,realQQUsed:false,realModelCalls:0,existingServicesChanged:false,onlineTouched:false,oldTasksRetried:false,paperEnabled:false,notCovered:['external login provider flow','real native QQ fault','24-hour endurance','production mixed versions']};
 fs.writeFileSync(path.join(outputDirectory,'acceptance.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}catch(e){
 if(page){await page.screenshot({path:path.join(outputDirectory,'failure.png'),fullPage:true}).catch(()=>{});fs.writeFileSync(path.join(outputDirectory,'failure-text.txt'),await page.locator('body').innerText().catch(()=>''));}
 fs.writeFileSync(path.join(outputDirectory,'failure.json'),JSON.stringify({code:e.code??'FULL_APP_CHECK_FAILED',message:e.message,checks,pageErrors:errors,managedResponses:responses},null,2));throw e;
}finally{await browser?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
