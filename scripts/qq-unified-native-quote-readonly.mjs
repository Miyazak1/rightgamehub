import fs from'node:fs';import{createHash}from'node:crypto';import{createRequire}from'node:module';import{NapCatControl}from'../apps/qq-channel/src/napcat-control.mjs';
const a=JSON.parse(fs.readFileSync('/config/api.private.json','utf8')),w=JSON.parse(fs.readFileSync('/config/worker.private.json','utf8'));
if(a.schemaVersion!=='qq-unified-live-api-v1'||a.labId!==w.labId||!/^qq_unified_live_[a-f0-9]{32}$/.test(a.labId)||new URL(a.databaseUrl).hostname!=='postgres')throw Error('LOCAL_LAB_REQUIRED');
const{Pool}=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg'),pool=new Pool({connectionString:a.databaseUrl,max:1,options:'-c default_transaction_read_only=on'}),sha=v=>createHash('sha256').update(String(v)).digest('hex');
try{
 const row=(await pool.query("SELECT i.event_ref FROM agent_interactions i JOIN agent_accounts a ON a.user_id=i.agent_user_id WHERE a.provision_key=$1 AND i.kind='message' AND i.channel='qq' AND i.input_json->>'message' LIKE $2 ORDER BY i.created_at DESC LIMIT 1",[a.labId,a.marker+' %'])).rows[0];
 if(!row||!Number.isSafeInteger(Number(row.event_ref)))throw Error('REAL_NEW_MESSAGE_REQUIRED');
 const native=new NapCatControl({token:w.env.QQ_NAPCAT_TOKEN,accessToken:w.env.QQ_ACCESS_TOKEN});
 const value=await native.post('/Debug/call',{action:'get_msg',params:{message_id:Number(row.event_ref)}}),data=native.unwrap(value),parts=Array.isArray(data?.message)?data.message:null;
 console.log(JSON.stringify({result:'LOCAL_NATIVE_QUOTE_SHAPE_READ',at:new Date().toISOString(),nativeIdSha256:sha(row.event_ref),readOnly:true,oneOffManagementAuth:true,newPersistentSampler:false,qqLoginRequested:false,qrRequested:false,servicesRestarted:false,shape:{topKeys:Object.keys(data??{}).sort(),messageIsArray:!!parts,segmentTypes:parts?.map(p=>p?.type),replyIds:parts?.filter(p=>p?.type==='reply').map(p=>({keys:Object.keys(p.data??{}).sort(),idSha256:p.data?.id==null?null:sha(p.data.id)})),rawMessageHasCanonicalReply:typeof data?.raw_message==='string'&&data.raw_message.includes('[CQ:reply,')},rawMessagesOrCredentialsPrinted:false}));
}finally{await pool.end();}
