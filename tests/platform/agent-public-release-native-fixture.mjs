// Synthetic external native QQ management/socket peer. No real account or
// outbound messages. The worker under test remains the unmodified QQ image.
import fs from 'node:fs';import http from 'node:http';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
const {WebSocket}=createRequire('/app/apps/qq-channel/package.json')('ws'),token=process.env.QQ_ACCESS_TOKEN,native=process.env.QQ_NAPCAT_TOKEN;
if(!/^[a-f0-9]{64}$/.test(token??'')||!/^[a-f0-9]{64}$/.test(native??''))throw Error('ISOLATED_NATIVE_FIXTURE_REQUIRED');
let socket,connecting=false,stopped=false;const counters={managementReads:0,configurationWrites:0,loginActions:0,messagesSent:0};
// This new fixture volume is initialized before any preservation baseline.
fs.writeFileSync('/data/retained-native-fixture','retained-login-fixture',{flag:'wx'});
const credential='synthetic-native-management',config={network:{websocketClients:[{name:'mooyu-admin-managed',enable:true,url:'ws://worker:6700/onebot/v11',messagePostFormat:'array',reportSelfMessage:false,reconnectInterval:5000,heartInterval:30000,token,debug:false}]}};
const server=http.createServer(async(q,r)=>{const chunks=[];for await(const b of q)chunks.push(b);let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');}catch{r.writeHead(400).end();return;}let data;
 if(q.url==='/fixture/receipts'){r.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(counters));return;}
 if(q.method!=='POST'){r.writeHead(404).end();return;}
 if(q.url==='/api/auth/login'){if(body.hash!==createHash('sha256').update(native+'.napcat').digest('hex')){r.writeHead(403).end();return;}data={Credential:credential};}
 else{if(q.headers.authorization!=='Bearer '+credential){r.writeHead(403).end();return;}counters.managementReads++;
  if(q.url==='/api/QQLogin/CheckLoginStatus')data={isLogin:true,isOffline:false,coreReady:true,loginPhase:'ready'};
  else if(q.url==='/api/QQLogin/GetQQLoginInfo')data={uin:'100000001'};
  else if(q.url==='/api/Debug/call'&&body.action==='get_group_info')data={group_id:100000002};
  else if(q.url==='/api/Debug/call'&&body.action==='get_group_member_info')data={user_id:100000001,group_id:100000002};
  else if(q.url==='/api/OB11Config/GetConfig')data=config;
  else{if(q.url==='/api/OB11Config/SetConfig')counters.configurationWrites++;else counters.loginActions++;r.writeHead(409,{'content-type':'application/json'}).end(JSON.stringify({code:1}));return;}
 }
 r.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({code:0,data}));});
await new Promise(resolve=>server.listen(6099,'0.0.0.0',resolve));
const connect=()=>{if(stopped||connecting||socket?.readyState===WebSocket.OPEN)return;connecting=true;const s=new WebSocket('ws://worker:6700/onebot/v11',{headers:{authorization:'Bearer '+token,'x-self-id':'100000001'}});socket=s;s.on('open',()=>{connecting=false;});s.on('close',()=>{connecting=false;});s.on('error',()=>{connecting=false;});s.on('message',()=>{counters.messagesSent++;});};
const timer=setInterval(connect,500);connect();process.once('SIGTERM',()=>{stopped=true;clearInterval(timer);socket?.terminate();server.close();});
