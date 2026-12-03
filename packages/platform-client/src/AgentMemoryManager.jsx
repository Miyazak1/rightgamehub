import React,{useEffect,useRef,useState}from'react';
import'./AgentMemoryManager.css';
const sameSource=(a,b)=>a&&b&&(a.kind==='conversation'&&b.kind==='conversation'?a.interactionId===b.interactionId:JSON.stringify(Object.keys(a).sort().map(k=>[k,a[k]]))===JSON.stringify(Object.keys(b).sort().map(k=>[k,b[k]])));
const labels={proposed:'待确认',active:'已确认',revoked:'已撤回',forgotten:'已停止召回',preference:'个人偏好',conversation:'聊天',research:'研究',editorial:'编辑'};
const errors={AGENT_MEMORY_REVISION_CONFLICT:'记录已改变，请刷新后再操作。',AGENT_MEMORY_SOURCE_QUOTE_REQUIRED:'偏好必须是所选本人消息中的原文。',AGENT_MEMORY_TERMINAL:'此记录已停止召回，不能重新激活。',AGENT_MEMORY_BUSY:'有另一项操作正在进行，请稍后刷新。',AGENT_MEMORY_SCOPE_LIMIT:'当前范围已达到管理上限。',AGENT_MEMORY_NOT_FOUND:'当前账号无法查看这条记录。',AGENT_MEMORY_EXPIRY_INVALID:'请选择未来的到期时间。'};
export default function AgentMemoryManager({api,owner,scope,onClose}){
 const identity=owner+':'+JSON.stringify(scope),epoch=useRef(0),controller=useRef(null),write=useRef(null),working=useRef(false),[state,setState]=useState({identity}),[value,setValue]=useState(''),[expiry,setExpiry]=useState(''),[editing,setEditing]=useState(null),[pending,setPending]=useState(null);
 const current=state.identity===identity?state:{identity},data=current.data,busy=current.busy,locked=busy||Boolean(current.recovery);
 const failure=e=>errors[e.code]??([401,403,404].includes(e.status)?'此范围尚未开放，或当前账号无权访问。':'暂时无法读取或更新记忆，请刷新重试。');
 async function perform(fn){if(working.current)return false;working.current=true;const generation=++epoch.current;controller.current?.abort();const c=new AbortController();controller.current=c;setState(s=>s.identity===identity?{...s,busy:true,error:null}:{identity,busy:true});try{const result=await fn(c.signal);if(generation===epoch.current&&!c.signal.aborted){setState(s=>({...s,identity,data:result,busy:false}));return true;}}catch(e){if(generation===epoch.current&&!c.signal.aborted)setState(s=>({...s,identity,busy:false,error:failure(e)}));}finally{if(generation===epoch.current)working.current=false;}return false;}
 const load=()=>perform(async signal=>(await api.getAgentMemoryWorkspace(scope,{signal})).data);
 useEffect(()=>{write.current=null;working.current=false;setState({identity});setEditing(null);setPending(null);setValue('');setExpiry('');if(owner&&api?.getAgentMemoryWorkspace)load();return()=>{epoch.current++;controller.current?.abort();};},[identity,api]);
 async function settle(attempt){
  if(working.current||write.current!==attempt||attempt.identity!==identity)return false;
  working.current=true;const generation=++epoch.current;controller.current?.abort();const c=controller.current=new AbortController();
  const active=()=>generation===epoch.current&&!c.signal.aborted&&write.current===attempt;
  setState(s=>({...s,identity,busy:true,error:null}));
  try{
   // A lost write response is reconciled with the original request ID. Once
   // acknowledged, a failed workspace read must never dispatch the write again.
   if(!attempt.acknowledged){await api.executeAgentMemoryCommand(attempt.scope,structuredClone(attempt.command),{signal:c.signal});attempt.acknowledged=true;}
   if(!active())return false;
   if(['propose','correct'].includes(attempt.command.operation)){setEditing(null);setValue('');setExpiry('');}
   const result=await api.getAgentMemoryWorkspace(attempt.scope,{signal:c.signal});
   if(!active())return false;
   write.current=null;setState({identity,data:result.data,busy:false});return true;
  }catch(e){
   if(!active())return false;
   const rejected=!attempt.acknowledged&&!attempt.uncertain&&e.status>=400&&e.status<500&&e.status!==408;
   if(rejected){write.current=null;setState(s=>({...s,busy:false,recovery:null,error:failure(e)}));}
   else{attempt.uncertain=true;setState(s=>({...s,busy:false,recovery:attempt.acknowledged?'refresh':'receipt',error:attempt.acknowledged?'操作已保存，列表尚未刷新。请刷新已保存的结果。':'操作结果尚未确认。请核对上次操作，勿重复保存。'}));}
  }finally{if(generation===epoch.current)working.current=false;}
  return false;
 }
 function command(operation,item,extra={}){
  if(write.current||working.current)return false;
  const attempt={identity,scope:structuredClone(scope),command:structuredClone({schemaVersion:'agent-memory-command-v1',requestId:crypto.randomUUID(),operation,expectedRevision:item?.revision??0,...(item?.memoryId?{memoryId:item.memoryId}:item?.reference?{reference:item.reference}:{}),...extra}),acknowledged:false,uncertain:false};
  write.current=attempt;return settle(attempt);
 }
 const explain=item=>perform(async signal=>{const result=await api.explainAgentMemory(scope,item.memoryId,{signal});return{...data,explanation:result.data};});
 return <section className="agent-memory-manager" aria-label="统一记忆管理" aria-busy={busy||false}>
  <header><div><small>小墨鱼 · 统一记忆</small><h2>记忆管理</h2></div><div><button type="button" disabled={busy||!owner} onClick={()=>write.current?.acknowledged?settle(write.current):load()}>刷新</button>{onClose&&<button type="button" onClick={onClose}>关闭</button>}</div></header>
  <p>{scope.scope==='operator'?'研究与编辑记忆，按操作者权限查看。':'当前账号、当前会话的记忆。QQ 与网页、不同群和不同用户的偏好分开管理。'}</p>
  <p className="memory-note">撤回或停止召回后，后续上下文不再使用该记录；原始消息、历史版本和旧锁仍保留。两套论文保持关闭。</p>
  {current.error&&<p role="alert">{current.error}</p>}{current.recovery&&<button type="button" disabled={busy} onClick={()=>write.current&&settle(write.current)}>{current.recovery==='refresh'?'刷新已保存的结果':'核对上次操作'}</button>}{!data&&!current.error&&<p role="status">{owner?'正在读取记忆…':'请先登录。'}</p>}
  {data&&<>
   {data.declaration&&<form onSubmit={e=>{e.preventDefault();const extra={sourceInteractionId:data.declaration.interactionId,value,...(expiry?{expiresAt:new Date(expiry).toISOString()}:{})};command(editing?'correct':'propose',editing,extra);}}>
    <h3>{editing?'更正偏好':'声明个人偏好'}</h3><p>只能选取下面本人消息的原文。保存后仍需明确确认，才会用于回答。</p><blockquote>{data.declaration.text}</blockquote>
    <label>偏好原文<textarea disabled={locked} required maxLength={2000} value={value} onChange={e=>setValue(e.target.value)}/></label><label>到期时间（可选）<input disabled={locked} type="datetime-local" value={expiry} onChange={e=>setExpiry(e.target.value)}/></label>
    <button disabled={locked||!value.trim()||!data.declaration.text.includes(value)}>保存待确认偏好</button>{editing&&<button type="button" disabled={locked} onClick={()=>{setEditing(null);setValue('');}}>取消更正</button>}
   </form>}
   <h3>受控记录</h3>{!data.items.length&&<p>当前范围暂无受控记录。</p>}
   <ul>{data.items.map(item=><li key={item.memoryId}><strong>{labels[item.kind]??item.kind} · {labels[item.state]??item.state}</strong><span>版本 {item.revision}{item.expiresAt?' · 到期 '+item.expiresAt:''}</span>{item.value&&<p>{item.value}</p>}
    <div className="memory-actions"><button disabled={busy} onClick={()=>explain(item)}>查看来源与操作记录</button>{item.kind==='preference'&&item.state==='proposed'&&<button disabled={locked} onClick={()=>command('confirm',item)}>确认使用此偏好</button>}
    {item.kind==='preference'&&['proposed','active'].includes(item.state)&&data.declaration&&<button disabled={locked} onClick={()=>{setEditing(item);setValue('');}}>更正</button>}
    {!['revoked','forgotten'].includes(item.state)&&<button disabled={locked} onClick={()=>setPending({operation:'revoke',item})}>撤回</button>}{item.state!=='forgotten'&&<button disabled={locked} onClick={()=>setPending({operation:'forget',item})}>停止召回</button>}</div>
   </li>)}</ul>
   <h3>现有记忆来源</h3><p>聊天最多显示最近 {data.limits.conversationTurns} 轮；研究最多 {data.limits.research} 条，编辑最多 {data.limits.editorial} 条。</p>
   <ul>{data.sources.map((source,index)=>{const controlled=data.items.find(item=>sameSource(item.sourceReference,source.reference));return<li key={index}><strong>{labels[source.kind]}</strong><p>{source.contentPreview}</p><details><summary>来源与校验摘要</summary><pre>{JSON.stringify({reference:source.reference,sha256:source.contentSha256,provenance:source.provenance},null,2)}</pre></details><button disabled={locked||Boolean(controlled)} onClick={()=>setPending({operation:'forget',item:{reference:source.reference,revision:0}})}>{controlled?'已有召回控制记录':'停止召回此来源'}</button></li>;})}</ul>
   {data.explanation&&<details open><summary>来源追溯与操作记录</summary><pre>{JSON.stringify(data.explanation,null,2)}</pre></details>}
  </>}
  {pending&&<div className="memory-confirm" role="alertdialog" aria-label="确认记忆操作"><p>确认{pending.operation==='revoke'?'撤回':'停止召回'}此记录？后续不再使用，原始历史仍保留，此操作不能在此重新激活。</p><button disabled={locked} onClick={()=>{command(pending.operation,pending.item);setPending(null);}}>确认操作</button><button disabled={locked} onClick={()=>setPending(null)}>取消</button></div>}
 </section>;
}
