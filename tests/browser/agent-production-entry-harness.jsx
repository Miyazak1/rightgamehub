import React,{useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';
import AgentMemoryManager from '../../packages/platform-client/src/AgentMemoryManager.jsx';
import {agentMemoryApi} from '../../packages/platform-api-client/src/agent-memory.mjs';
const fixture=await(await fetch('/fixture.json')).json();
function Harness(){
 const [role,setRole]=useState('user'),[narrow,setNarrow]=useState(false);
 const api=useMemo(()=>agentMemoryApi(async(url,options={})=>{
  const response=await fetch(url,{method:options.method??'GET',headers:{'content-type':'application/json','x-local-fixture-role':role},body:options.body?JSON.stringify(options.body):undefined,signal:options.signal});const result=await response.json();
  if(!response.ok)throw Object.assign(Error(),{status:response.status,code:result.error?.code});return result;
 }),[role]);
 const scope=role==='operator'?{scope:'operator',agentId:fixture.agentId}:{scope:'conversation',interactionId:fixture.anchorId};
 return<main style={{maxWidth:narrow?360:900,margin:'24px auto',fontFamily:'system-ui'}}><h1>正式入口 · 本地联合验收</h1><p>合成账号，真实认证 API 与独立数据库；不连接线上，不调用真实模型。</p><nav><label>当前测试账号<select value={role} onChange={e=>setRole(e.target.value)}><option value="user">本人</option><option value="other">其他账号</option><option value="operator">操作者</option></select></label><label><input type="checkbox" checked={narrow} onChange={e=>setNarrow(e.target.checked)}/>窄屏</label></nav><AgentMemoryManager key={role} api={api} owner={fixture.users[role]} scope={scope}/></main>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
