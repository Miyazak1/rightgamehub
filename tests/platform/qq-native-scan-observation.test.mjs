import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import crypto from'node:crypto';
const source=fs.readFileSync(new URL('../../deploy/agent-plugins/agent-unified-20261202/server-qr-live-observe-20261203.sh',import.meta.url),'utf8'),match=source.match(/^const SCAN_PROBE=("(?:[^"\\]|\\.)*"),CACHED_PROBE=/m);assert(match);
const body=JSON.parse(match[1]).replace("import crypto from'node:crypto';import fs from'node:fs';",'');
async function exercise(mode){
 let now=1796256000000,polls=0;const outputs=[],paths=[],token='private-fixture-observation-token',credential='private-fixture-credential',qr='https://qq.com/private-fixture-qr';
 class FakeDate extends Date{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}}
 const fetch=async(url,options)=>{const endpoint=new URL(url).pathname;paths.push(endpoint);assert(['/api/auth/login','/api/QQLogin/CheckLoginStatus','/api/QQLogin/GetQQLoginInfo'].includes(endpoint));
  if(endpoint.endsWith('/auth/login'))return Response.json(mode==='rate'?{code:-1,message:'login rate limit'}:{code:0,data:{Credential:credential}});
  assert.equal(options.headers.authorization,'Bearer '+credential);
  if(endpoint.endsWith('/GetQQLoginInfo'))return Response.json({code:0,data:{uin:mode==='wrong-account'?'100000005':'3922489710'}});
  polls++;const phase=mode==='waiting'?'waiting_qrcode':polls<2?'waiting_qrcode':polls<4?'qrcode_scanned':'ready';return Response.json({code:0,data:{loginPhase:phase,isLogin:phase==='ready',isOffline:false,coreReady:phase==='ready',qrcodeurl:qr+(polls>1?'new':'old')}});
 };
 const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
 await new AsyncFunction('crypto','process','fetch','console','Date','setTimeout',body)(crypto,{env:{QQ_NAPCAT_TOKEN:token}},fetch,{log:s=>outputs.push(JSON.parse(s))},FakeDate,(fn,ms)=>{now+=ms;fn();});
 const serialized=JSON.stringify(outputs);assert(!serialized.includes(token)&&!serialized.includes(credential)&&!serialized.includes(qr));assert.equal(paths.filter(p=>p.endsWith('/auth/login')).length,1);return{outputs,paths,polls};
}
test('one-auth scan observer sees fresh QR, scan, ready and stability without requesting any QR or login',async()=>{const{outputs}=await exercise('ready');const end=outputs.at(-1);assert.equal(outputs[0].instruction,'READY_FOR_ONE_FRESH_SCAN');assert.deepEqual(end.observedPhases,['waiting_qrcode','qrcode_scanned','ready']);assert.equal(end.stableLoginConfirmed,true);assert.equal(end.qrChangedDuringObservation,true);assert.equal(end.qqLoginRequested,false);assert.equal(end.qrRequested,false);});
test('waiting, wrong account and management rate limit remain closed without retrying authentication',async()=>{for(const mode of['waiting','wrong-account','rate']){const{outputs,polls}=await exercise(mode),end=outputs.at(-1);assert.notEqual(end.stableLoginConfirmed,true);if(mode==='rate'){assert.equal(polls,0);assert.equal(end.code,'MANAGEMENT_RATE_LIMITED');}else assert.equal(end.stableLoginConfirmed,false);}});
