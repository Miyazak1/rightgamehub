import React,{useEffect,useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';
import AgentSessionManager from '../../packages/platform-client/src/AgentSessionManager.jsx';import {agentSessionsApi} from '../../packages/platform-api-client/src/agent-sessions.mjs';
function Harness(){
 const[fixture,setFixture]=useState(null),[actor,setActor]=useState('a'),[anchor,setAnchor]=useState({}),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{fetch('/fixture').then(r=>r.json()).then(v=>{setFixture(v);setAnchor(v.anchors);});},[]);
 const api=useMemo(()=>agentSessionsApi(async(url,options={})=>{const r=await fetch(url,{method:options.method??'GET',headers:{'content-type':'application/json','x-local-actor':actor},body:options.body?JSON.stringify(options.body):undefined,signal:options.signal}),v=await r.json();if(!r.ok)throw Object.assign(Error(v.error?.code??'REQUEST_FAILED'),{status:r.status});return v;}),[actor]);
 async function message(){setBusy(true);setNotice('正在处理本轮新消息…');try{const r=await fetch('/fixture/message',{method:'POST',headers:{'content-type':'application/json','x-local-actor':actor},body:'{}'}),v=await r.json();if(!r.ok)throw Error('NEW_MESSAGE_FAILED');setAnchor(s=>({...s,[actor]:v.id}));setNotice('新消息已完成；当前摘要锚点已更新。');}catch{setNotice('新消息尚未完成；保留原记录，不自动重试。');}finally{setBusy(false);}}
 return <main style={{maxWidth:720,margin:'1rem auto',padding:12,fontFamily:'system-ui'}}><h1>共享会话管理：本地真实 API 验收</h1><p>全新隔离数据区，两个本地 Web 身份。QQ 群验收另走真实 QQ。不会改原账号、权限或历史。</p><label>当前本地参与者<select aria-label="当前本地参与者" value={actor} onChange={e=>setActor(e.target.value)} disabled={busy}><option value="a">参与者 A</option><option value="b">参与者 B</option></select></label>
 <p>邀请对方可填写：{actor==='a'?'shared-peer-b':'shared-peer-a'}</p><button disabled={!fixture||busy} onClick={message}>发送本轮新测试消息并更新摘要</button>
 <button onClick={async()=>{await fetch('/fixture/lose-next-ack',{method:'POST'});setNotice('下次会话写入后仅模拟回执丢失，真实记录保留。');}}>模拟下次回执丢失</button><button onClick={async()=>{await fetch('/fixture/fail-next-read',{method:'POST'});setNotice('下次列表读取模拟失败。');}}>模拟下次读取失败</button>
 <p role="status">{notice}</p>{fixture&&<AgentSessionManager api={api} owner={fixture.users[actor]} interactionId={anchor[actor]}/>}
 </main>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
