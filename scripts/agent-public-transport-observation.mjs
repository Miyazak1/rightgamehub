// Public, read-only TCP observation contracts. No process, Docker, login,
// network request or fault executor is imported or exposed by this module.
const fail=code=>{throw Error(code);};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function ipv4(v){return typeof v==='string'&&/^\d+\.\d+\.\d+\.\d+$/.test(v)&&v.split('.').every(n=>Number(n)<=255);}
export function socketTuple(raw,{localIP,peerIP,port=6700}){
 if(!ipv4(localIP)||!ipv4(peerIP)||localIP===peerIP||port!==6700)fail('SOCKET_ENDPOINT_INVALID');
 const lines=raw.trim().split(/\r?\n/).filter(Boolean);
 if(lines.length!==1)fail('EXACTLY_ONE_ESTABLISHED_SOCKET_REQUIRED');
 const m=lines[0].trim().match(/^(?:ESTAB\s+)?\d+\s+\d+\s+([0-9.]+):(\d+)\s+([0-9.]+):(\d+)$/);
 if(!m||m[1]!==localIP||m[3]!==peerIP||Number(m[2])!==port||Number(m[4])<1||Number(m[4])>65535)fail('SOCKET_PEER_MISMATCH');
 return {localIP,localPort:port,peerIP,peerPort:Number(m[4])};
}
export function killFilter(t){
 socketTuple(`0 0 ${t.localIP}:${t.localPort} ${t.peerIP}:${t.peerPort}`,{localIP:t.localIP,peerIP:t.peerIP});
 return ['-4','-K','state','established','src',t.localIP,'sport','=',':'+t.localPort,'dst',t.peerIP,'dport','=',':'+t.peerPort];
}
function binding(value){
 if(!value||Object.keys(value).sort().join(',')!=='botId,groupId'||![value.botId,value.groupId].every(v=>typeof v==='string'&&/^[1-9][0-9]{0,19}$/.test(v)))fail('EXACT_TRANSPORT_BINDING_REQUIRED');
 return Object.freeze({botId:value.botId,groupId:value.groupId});
}
function healthy(s,expected,now){
 const r=s?.runtime??{},age=now-Date.parse(r.verifiedAt);
 return s?.binding?.botId===expected.botId&&s.groupId===expected.groupId&&s.paperEnabled===false&&r.snapshotVersion===2&&r.available===true&&r.loggedIn===true&&r.coreReady===true&&r.accountMatches===true&&r.groupReady===true&&r.connected===true&&r.observation==='fresh'&&r.restartRequired===false&&age>=0&&age<=30000;
}
export async function observeReconnect({initial,expectedBinding,faultAt,readTuple,readSample,sleep=wait,now=Date.now,timeout=90000}){
 const expected=binding(expectedBinding),start=structuredClone(initial);
 killFilter(start);
 if(!Number.isFinite(faultAt)||!Number.isSafeInteger(timeout)||timeout<1||timeout>90000||[readTuple,readSample,sleep,now].some(fn=>typeof fn!=='function'))fail('BOUNDED_TRANSPORT_OBSERVATION_REQUIRED');
 const began=now();if(!Number.isFinite(began)||began<faultAt||began-faultAt>90000)fail('RECENT_TRANSPORT_FAULT_TIME_REQUIRED');
 const samples=[];let firstRecovery=null,previousTime=began;
 while(true){
  const at=now();if(!Number.isFinite(at)||at<previousTime)fail('MONOTONIC_TRANSPORT_CLOCK_REQUIRED');previousTime=at;if(at-faultAt>=timeout)break;
  let s=null,t=null;try{t=readTuple();killFilter(t);s=readSample();}catch{/* Transient reads never execute or retry a fault. */}
  const ready=t&&t.localIP===start.localIP&&t.peerIP===start.peerIP&&t.localPort===start.localPort&&t.peerPort!==start.peerPort&&healthy(s,expected,at)&&Date.parse(s.runtime.verifiedAt)>faultAt;
  if(ready){
   firstRecovery??=at;
   if(!samples.some(x=>x.verifiedAt===s.runtime.verifiedAt))samples.push({verifiedAt:s.runtime.verifiedAt,connected:true,loggedIn:true});
   if(samples.length>=3)return {reconnectedMilliseconds:firstRecovery-faultAt,observedMilliseconds:at-faultAt,freshHealthySnapshots:samples.length,newTupleObserved:true,loginRetained:true};
  }
  await sleep(1000);
 }
 fail('AUTOMATIC_RECONNECT_NOT_PROVEN_NO_RETRY');
}
