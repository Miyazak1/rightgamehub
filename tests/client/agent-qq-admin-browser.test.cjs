const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');
const playwright=process.env.GAMEHUB_COMMUNITY_PLAYWRIGHT_PATH;
test('QQ admin UI handles StrictMode, QR privacy, CAS conflicts, pause, dirty polling and revoked access',{skip:!playwright,timeout:90000},async t=>{
 const {build}=require('../browser-build.cjs'),{chromium}=require(playwright),app=require('../../apps/api/node_modules/fastify')();let browser;const errors=[];t.after(async()=>{await browser?.close();await app.close();});
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import AgentQQAdmin from './packages/platform-client/src/AgentQQAdmin.jsx';import AgentPluginAdmin from './packages/platform-client/src/AgentPluginAdmin.jsx';import './packages/platform-client/src/styles.css';
 window.__loginCalls=0;window.__loginOutcome='submitted';window.__loginHold=false;window.__saves=[];window.__deny=false;window.__conflict=false;window.__hold=false;window.__qrHold=false;window.__qrError=null;window.__statusCalls=0;
 window.__state={revision:1,loginRevision:1,settings:{enabled:true,groupId:'200000001',allowedUsers:['300000001'],dailyCalls:20,dailyTokens:100000,userDailyCalls:10,userMinuteMessages:3,groupMinuteMessages:10},runtime:{available:true,loggedIn:false,coreReady:false,accountMatches:false,groupReady:false,connected:false,phase:'waiting_qrcode'},status:{budget:{calls:3,tokens:5000},review:[]},audit:[]};
 const api={getAdminAgentQQ:async()=>{window.__statusCalls++;await new Promise(r=>setTimeout(r,10));if(window.__deny)throw Object.assign(Error(),{code:'QQ_ADMIN_REQUIRED',status:403});if(window.__unavailable)throw Object.assign(Error(),{code:'QQ_CONTROL_UNAVAILABLE',status:503});return{data:structuredClone(window.__state)};},
 getAdminAgentPlugins:async()=>({data:{checkedAt:new Date().toISOString(),plugins:[{id:'mooyu.qq.article-submissions',name:'Word 投稿',kind:'submission',state:'running',enabled:true,intakePaused:window.__state.settings.articleIntakePaused===true,responseEnabled:window.__state.settings.enabled}]}}),
 getAdminAgentQQCode:async()=>{if(window.__qrHold)await new Promise(r=>window.__qrRelease=r);if(window.__qrError)throw Object.assign(Error(),{code:window.__qrError,status:503});return{data:{qrText:'https://ssl.ptlogin2.qq.com/synthetic-ui-test',expiresAt:new Date(Date.now()+60000).toISOString(),loginRevision:window.__state.loginRevision}};},
 refreshAdminAgentQQCode:async(_id,body)=>{window.__state.loginRevision++;return{data:{loginRevision:window.__state.loginRevision}};},
 loginAdminAgentQQPassword:async(_id,body)=>{if(body.password!=='synthetic-ui-password')throw Object.assign(Error(),{code:'QQ_CONTROL_INPUT'});window.__loginCalls++;if(window.__loginHold)await new Promise(r=>window.__loginRelease=r);window.__state.loginRevision++;return {data:{loginRevision:window.__state.loginRevision,outcome:window.__loginOutcome,verification:'new_device'}};},
 updateAdminAgentQQ:async(_id,body)=>{window.__saves.push(structuredClone(body));if(window.__conflict||body.expectedRevision!==window.__state.revision)throw Object.assign(Error(),{code:'QQ_SETTINGS_CONFLICT',status:409});if(window.__hold)await new Promise(r=>window.__release=r);window.__state.revision++;window.__state.settings={articleIntakePaused:window.__state.settings.articleIntakePaused,...structuredClone(body.settings)};return{data:structuredClone(window.__state)};}};
 const agentId="11111111-1111-4111-8111-111111111111";
 function AdminFixture(){const [settingsUpdate,setSettingsUpdate]=React.useState(null);return <main style={{maxWidth:840,margin:'20px auto',padding:20}}><AgentPluginAdmin api={api} agentId={agentId} onQQSettingsSaved={setSettingsUpdate}/><AgentQQAdmin api={api} agentId={agentId} settingsUpdate={settingsUpdate}/></main>;}
 createRoot(document.getElementById('root')).render(<React.StrictMode><AdminFixture/></React.StrictMode>);`;
 const bundle=await build({stdin:{contents:entry,resolveDir:path.resolve(__dirname,'../..'),loader:'jsx'},bundle:true,write:false,platform:'browser',format:'iife',nodePaths:[path.resolve('packages/platform-client/node_modules')],logLevel:'silent'});
 app.get('/',async(_req,reply)=>reply.type('text/html').send('<!doctype html><html><meta charset="utf-8"><div id="root"></div><script src="/fixture.js"></script></html>'));app.get('/fixture.js',async(_req,reply)=>reply.type('text/javascript').send(bundle.outputFiles[0].text));
 await app.listen({host:'127.0.0.1',port:0});browser=await chromium.launch({headless:true,channel:process.env.GAMEHUB_BROWSER_CHANNEL});const page=await browser.newPage({viewport:{width:1100,height:1050}});page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+app.server.address().port);
 await page.getByLabel('默认群号').waitFor();assert.equal(await page.getByLabel('默认群号').inputValue(),'200000001');
 await page.getByRole('status').filter({hasText:'扫码恢复登录'}).waitFor();
 await page.getByLabel('专用 QQ 号',{exact:true}).fill('100000001');await page.getByLabel('QQ 密码',{exact:true}).fill('synthetic-ui-password');
 await page.evaluate(()=>{window.__loginHold=true;window.__loginOutcome='verification_required';});await page.getByRole('button',{name:'使用密码登录',exact:true}).click();
 await page.waitForFunction(()=>!!window.__loginRelease);assert.equal(await page.getByLabel('QQ 密码',{exact:true}).inputValue(),'');assert.equal(await page.getByLabel('QQ 密码',{exact:true}).isDisabled(),true);
 await page.evaluate(()=>window.__loginRelease());await page.getByRole('status').filter({hasText:'新设备验证'}).waitFor();assert.equal(await page.evaluate(()=>window.__loginCalls),1);assert.equal(await page.getByLabel('QQ 密码',{exact:true}).inputValue(),'');
 assert(!await page.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage})).then(value=>value.includes('synthetic-ui-password')));
 if(process.env.MOOYU_QQ_SCREENSHOT_DIR){await fs.mkdir(process.env.MOOYU_QQ_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.MOOYU_QQ_SCREENSHOT_DIR,'qq-password-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await page.screenshot({path:path.join(process.env.MOOYU_QQ_SCREENSHOT_DIR,'qq-password-mobile.png'),fullPage:true});await page.setViewportSize({width:1100,height:1050});}

 await page.evaluate(()=>{window.__qrHold=true;window.__qrError='QQ_GATEWAY_UNAVAILABLE';});
 await page.getByRole('button',{name:'显示登录二维码',exact:true}).click();await page.waitForFunction(()=>!!window.__qrRelease);
 assert.equal(await page.getByRole('button',{name:'正在检查登录状态…',exact:true}).isDisabled(),true);
 await page.evaluate(()=>{window.__qrHold=false;window.__qrRelease();});await page.getByRole('alert').filter({hasText:'QQ 登录网关暂时不可用'}).waitFor();
 const beforePoll=await page.evaluate(()=>window.__statusCalls);await page.waitForFunction(n=>window.__statusCalls>n,beforePoll);await page.waitForTimeout(100);
 assert.equal(await page.getByRole('alert').filter({hasText:'QQ 登录网关暂时不可用'}).isVisible(),true);
 await page.evaluate(()=>{window.__qrError=null;});
 await page.getByRole('button',{name:'显示登录二维码',exact:true}).click();await page.locator('.qq-admin-qr svg').waitFor();assert.equal(await page.getByRole('alert').count(),0);assert.equal(await page.evaluate(()=>Object.keys(localStorage).length),0);assert(!await page.locator('.qq-admin-qr').innerText().then(s=>s.includes('ptlogin2')));
 await page.getByLabel('默认群号').fill('200000002');await page.evaluate(()=>{window.__conflict=true;});await page.getByRole('button',{name:'保存 QQ 设置',exact:true}).click();await page.getByRole('alert').filter({hasText:'另一位管理员'}).waitFor();
 await page.evaluate(()=>{window.__state.revision=2;window.__state.settings.groupId='200000003';});await page.waitForTimeout(5200);assert.equal(await page.getByLabel('默认群号').inputValue(),'200000002');
 await page.getByRole('button',{name:'放弃修改并重新载入',exact:true}).click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('input[inputmode=numeric]')).some(input=>input.value==='200000003'));
 await page.getByLabel('默认群号').fill('200000004');await page.evaluate(()=>{window.__conflict=false;window.__hold=true;});await page.getByRole('button',{name:'保存 QQ 设置',exact:true}).click();await page.waitForFunction(()=>!!window.__release);assert.equal(await page.getByLabel('默认群号').isDisabled(),true);
 await page.evaluate(()=>{window.__hold=false;window.__release();});await page.getByRole('status').filter({hasText:'设置已保存'}).waitFor();assert.equal(await page.evaluate(()=>window.__saves.at(-1).expectedRevision),2);
 const articleCard=page.getByRole('article',{name:'Word 投稿'});
 await articleCard.getByRole('button',{name:'管理投稿群权限'}).click();
 const articleRules=page.getByRole('group',{name:'Word 投稿群权限'});
 await articleRules.getByRole('button',{name:'添加投稿群规则'}).click();
 const rule=articleRules.getByRole('group',{name:'投稿群规则 1'});
 await rule.getByLabel('群号').fill('200000005');
 assert.equal(await rule.getByLabel('开放范围').inputValue(),'closed');
 await rule.getByLabel('开放范围').selectOption('selected');
 await rule.getByLabel('群聊授权 QQ').fill('300000009');
 await page.getByRole('button',{name:'保存 QQ 设置',exact:true}).click();
 await page.waitForFunction(()=>window.__state.settings.access?.groups[0].mode==='selected');
 await rule.getByLabel('开放范围').selectOption('all');await page.getByRole('group',{name:'私聊白名单'}).getByLabel('授权 QQ').fill('300000009');
 await page.getByRole('button',{name:'保存 QQ 设置',exact:true}).click();
 await page.waitForFunction(()=>window.__state.settings.access?.privateUsers.includes('300000009'));
 assert.deepEqual(await page.evaluate(()=>window.__state.settings.access.groups),[{capability:'article-submissions',groupId:'200000005',mode:'all',users:[]}]);
 const beforePause=await page.evaluate(()=>JSON.parse(JSON.stringify(window.__state.settings)));
 await articleCard.getByRole('button',{name:'暂停接收新稿'}).click();
 await articleCard.getByRole('status').filter({hasText:'仍可审核已有投稿'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.__state.settings),{...beforePause,articleIntakePaused:true});
 await articleCard.getByRole('button',{name:'恢复接收新稿'}).click();
 await articleCard.getByRole('status').filter({hasText:'已恢复接收新稿'}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.__state.settings),{...beforePause,articleIntakePaused:false});
 await page.getByLabel('启用 QQ 能力').uncheck();await page.getByRole('button',{name:'保存 QQ 设置',exact:true}).click();await page.waitForFunction(()=>window.__state.settings.enabled===false);assert.equal(await page.evaluate(()=>window.__state.status.budget.calls),3);
 await page.getByRole('button',{name:'显示登录二维码',exact:true}).click();await page.locator('.qq-admin-qr svg').waitFor();await page.evaluate(()=>{window.__state.runtime={available:true,loggedIn:true,coreReady:true,accountMatches:true,groupReady:true,connected:true,phase:'ready'};});await page.locator('.qq-admin-qr').waitFor({state:'detached',timeout:8000});await page.getByText('登录状态已保存在服务器',{exact:false}).waitFor();
 if(process.env.MOOYU_QQ_SCREENSHOT_DIR){await fs.mkdir(process.env.MOOYU_QQ_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.MOOYU_QQ_SCREENSHOT_DIR,'qq-admin-desktop.png'),fullPage:true});await page.setViewportSize({width:390,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await page.screenshot({path:path.join(process.env.MOOYU_QQ_SCREENSHOT_DIR,'qq-admin-mobile.png'),fullPage:true});}
 assert.equal(await page.getByRole('status').filter({hasText:'扫码恢复登录'}).count(),0);
 await page.evaluate(()=>{window.__unavailable=true;});await page.getByRole('button',{name:'刷新状态',exact:true}).click();await page.getByRole('status').filter({hasText:'不代表 QQ 已退出登录'}).waitFor();assert.equal(await page.locator('.agent-state.is-ready').count(),0);
 await page.evaluate(()=>{window.__unavailable=false;});await page.getByRole('button',{name:'刷新状态',exact:true}).click();await page.locator('.agent-state.is-ready').waitFor();
 await page.evaluate(()=>{window.__state.runtime={...window.__state.runtime,groupReady:false,groupState:'unknown'};});await page.getByRole('button',{name:'刷新状态',exact:true}).click();await page.getByRole('status').filter({hasText:'群状态查询尚未成功'}).waitFor();assert.equal(await page.getByText('请确认专用 QQ 已加入设置的群。',{exact:true}).count(),0);
 await page.evaluate(()=>{window.__state.runtime={...window.__state.runtime,accountMatches:false,accountState:'unknown'};});await page.getByRole('button',{name:'刷新状态',exact:true}).click();await page.getByRole('status').filter({hasText:'暂时无法核对专用账号'}).waitFor();assert.equal(await page.getByRole('alert').filter({hasText:'登录的 QQ 与专用账号不一致'}).count(),0);
 await page.evaluate(()=>{window.__state.runtime={...window.__state.runtime,available:false};});await page.getByRole('button',{name:'刷新状态',exact:true}).click();await page.getByRole('button',{name:'检查并获取登录二维码',exact:true}).click();await page.locator('.qq-admin-qr svg').waitFor();
 if(process.env.MOOYU_QQ_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.MOOYU_QQ_SCREENSHOT_DIR,'qq-unknown-state-qr-desktop.png'),fullPage:true});
 await page.evaluate(()=>{window.__state.runtime={available:true,loggedIn:true,coreReady:true,accountMatches:true,groupReady:true,connected:true,phase:'ready'};});await page.getByRole('button',{name:'刷新状态',exact:true}).click();await page.locator('.qq-admin-qr').waitFor({state:'detached'});
 await page.evaluate(()=>{window.__state.runtime.connected=false;});await page.getByRole('button',{name:'刷新状态',exact:true}).click();await page.getByRole('status').filter({hasText:'无需重新扫码'}).waitFor();assert.equal(await page.getByRole('button',{name:'显示登录二维码',exact:true}).count(),0);
 await page.evaluate(()=>{window.__state.runtime={available:true,loggedIn:false,coreReady:false,accountMatches:false,groupReady:false,connected:false,phase:'waiting_qrcode'};});await page.getByRole('status').filter({hasText:'扫码恢复登录'}).waitFor({timeout:8000});await page.getByLabel('QQ 密码',{exact:true}).fill('synthetic-ui-password');
 await page.evaluate(()=>{window.__deny=true;});await page.getByRole('alert').filter({hasText:'管理员权限'}).waitFor({timeout:8000});assert.equal(await page.getByLabel('默认群号').count(),0);assert.equal(await page.locator('.qq-admin-qr').count(),0);assert.deepEqual(errors,[]);
});
