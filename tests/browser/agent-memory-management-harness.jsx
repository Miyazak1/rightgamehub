import React,{useMemo,useState}from'react';import{createRoot}from'react-dom/client';
import AgentMemoryManager from'../../packages/platform-client/src/AgentMemoryManager.jsx';
const id='00000000-0000-4000-8000-000000000001',source={kind:'conversation',interactionId:id,part:'request'},stores=new Map();
const clone=v=>structuredClone(v),limits={conversationTurns:4,research:20,editorial:200};
function Harness(){const[owner,setOwner]=useState('甲'),[narrow,setNarrow]=useState(false),[delay,setDelay]=useState(false),[unavailable,setUnavailable]=useState(false),[conflict,setConflict]=useState(false);
 const api=useMemo(()=>{
  const wait=async signal=>{await new Promise(r=>setTimeout(r,delay?1400:30));if(signal?.aborted)throw new DOMException('Aborted','AbortError');if(unavailable)throw Object.assign(Error(),{status:404});};
  const store=()=>{if(!stores.has(owner))stores.set(owner,{items:[],declaration:{interactionId:id,text:owner==='甲'?'我喜欢简短回答，也喜欢详细回答':'乙的独立会话，偏好尚未声明'},sources:[{kind:'conversation',reference:source,contentPreview:'本人的历史聊天，可查看来源并停止召回。',contentSha256:'fixture-digest',provenance:{table:'agent_interactions'}}],limits});return stores.get(owner);};
  return{
   async getAgentMemoryWorkspace(_scope,{signal}={}){await wait(signal);return{data:clone(store())};},
   async explainAgentMemory(_scope,memoryId,{signal}={}){await wait(signal);return{data:{source,sourceSha256:'fixture-digest',memoryId,physicalContentDeleted:false,events:[{operation:'propose',revision:1},{operation:'confirm',revision:2}]}};},
   async executeAgentMemoryCommand(_scope,c,{signal}={}){await wait(signal);if(conflict)throw Object.assign(Error(),{code:'AGENT_MEMORY_REVISION_CONFLICT'});const s=store();if(c.operation==='propose')s.items.push({memoryId:crypto.randomUUID(),kind:'preference',value:c.value,state:'proposed',revision:1});else if(c.reference)s.items.push({memoryId:crypto.randomUUID(),kind:'conversation',sourceReference:c.reference,state:'forgotten',revision:1});else{const item=s.items.find(i=>i.memoryId===c.memoryId);item.revision++;if(c.operation==='correct'){item.value=c.value;item.state='proposed';}else item.state=({confirm:'active',revoke:'revoked',forget:'forgotten'})[c.operation];if(['revoked','forgotten'].includes(item.state))delete item.value;}return{data:{}};},
  };
 },[owner,delay,unavailable,conflict]);
 return <main style={{maxWidth:narrow?360:900,margin:'24px auto',fontFamily:'system-ui'}}><h1>统一记忆 · 本地界面验收</h1><p>仅界面夹具，无模型、QQ 或线上连接；数据库与权限另有独立验收。</p><nav style={{display:'flex',flexWrap:'wrap',gap:12,marginBottom:20}}><label>测试账号<select value={owner} onChange={e=>setOwner(e.target.value)}><option>甲</option><option>乙</option></select></label><label><input type="checkbox" checked={narrow} onChange={e=>setNarrow(e.target.checked)}/>窄屏</label><label><input type="checkbox" checked={delay} onChange={e=>setDelay(e.target.checked)}/>延迟响应</label><label><input type="checkbox" checked={unavailable} onChange={e=>setUnavailable(e.target.checked)}/>接口未开放</label><label><input type="checkbox" checked={conflict} onChange={e=>setConflict(e.target.checked)}/>版本冲突</label></nav><AgentMemoryManager key={owner} api={api} owner={owner} scope={{scope:'conversation',interactionId:id}}/></main>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
