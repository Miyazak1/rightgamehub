import React,{useEffect,useRef,useState} from 'react';
import './AgentSessionManager.css';
const labels={open:'进行中',closed:'已关闭',expired:'已到期',joined:'已加入',invited:'待加入',left:'已退出',none:'未加入'};
export default function AgentSessionManager({api,owner,interactionId,onClose,enableSharing=true}){
 const identity=owner+':'+interactionId,epoch=useRef(0),controller=useRef(null),pending=useRef(null);
 const [state,setState]=useState({identity,data:null,projection:null,error:'',busy:false,uncertain:false}),[title,setTitle]=useState(''),[invitees,setInvitees]=useState(''),[confirm,setConfirm]=useState(null);
 const current=state.identity===identity?state:{identity,data:null,projection:null,error:'',busy:false,uncertain:false};
 async function load(){
  const n=++epoch.current;controller.current?.abort();const c=controller.current=new AbortController();setState(s=>({...s,identity,busy:true,error:''}));
  try{const view=enableSharing?await api.listAgentSessions(interactionId,{signal:c.signal}):{data:{items:[]}};if(n!==epoch.current)return;setState(s=>({...s,identity,data:view.data,busy:false}));
   try{const p=await api.getAgentConversationProjection(interactionId,{signal:c.signal});if(n===epoch.current)setState(s=>({...s,projection:p.data}));}catch(e){if(n===epoch.current&&!c.signal.aborted)setState(s=>({...s,projection:null}));}
  }catch(e){if(n===epoch.current&&!c.signal.aborted)setState(s=>({...s,data:null,projection:null,busy:false,error:'暂时无法读取话题，请检查登录和会话权限。'}));}
 }
 useEffect(()=>{pending.current=null;setTitle('');setInvitees('');setConfirm(null);setState({identity,data:null,projection:null,error:'',busy:false,uncertain:false});if(owner)load();return()=>{epoch.current++;controller.current?.abort();};},[identity,api]);
 async function execute(operation,item,extra={},retry=false){
  const n=++epoch.current;controller.current?.abort();const c=controller.current=new AbortController();
  const command=retry?pending.current:{schemaVersion:'agent-session-command-v1',requestId:crypto.randomUUID(),operation,expectedRevision:item?.revision??0,...(item?{sessionId:item.sessionId}:{}),...extra};if(!command)return;
  pending.current=command;setState(s=>({...s,identity,busy:true,error:''}));
  try{await api.executeAgentSessionCommand(interactionId,command,{signal:c.signal});if(n!==epoch.current)return;pending.current=null;setState(s=>({...s,uncertain:false,busy:false}));setConfirm(null);if(operation==='create'){setTitle('');setInvitees('');}await load();}
  catch(e){if(n!==epoch.current||c.signal.aborted)return;const uncertain=!e.status||e.status>=500;if(!uncertain)pending.current=null;setState(s=>({...s,busy:false,uncertain,error:uncertain?'操作结果尚未确认。请核对同一次操作，勿重复新建。':'操作未完成，话题状态或权限可能已变化，请刷新后查看。'}));}
 }
 return <section className="agent-session-manager" aria-label="共享话题与会话摘要" aria-busy={current.busy}>
  <header><h2>{enableSharing?'共享话题':'会话摘要'}</h2><div><button type="button" disabled={current.busy} onClick={load}>刷新</button>{onClose&&<button type="button" onClick={onClose}>关闭</button>}</div></header>
  <p>加入后只共享本话题的新消息。私人历史、个人偏好和工具权限不会共享；退出后停止召回本人的贡献，原记录仍保留。</p>
  {current.error&&<p role="alert">{current.error}</p>}{current.uncertain&&<button disabled={current.busy} onClick={()=>execute(null,null,{},true)}>核对上次操作</button>}
  {enableSharing&&<form onSubmit={e=>{e.preventDefault();execute('create',null,{title,invitees:invitees.split(/\s+/).filter(Boolean)});}}>
   <label>新话题名称<input maxLength={100} required value={title} onChange={e=>setTitle(e.target.value)}/></label>
   <label>邀请账号（账号主页标识，每行一位）<textarea value={invitees} maxLength={1200} onChange={e=>setInvitees(e.target.value)}/></label>
   <button disabled={current.busy||current.uncertain||!title.trim()}>创建并加入话题</button>
  </form>}
  {!current.data&&!current.error&&<p role="status">{owner?'正在读取…':'请先登录。'}</p>}
  <ul>{current.data?.items.map(item=><li key={item.sessionId}><strong>{item.title}</strong><p>{labels[item.state]} · {labels[item.participation]} · {item.members} 人{item.focused?' · 当前话题':''}</p><small>到期：{new Date(item.expiresAt).toLocaleString()}</small>
   {item.state==='open'&&<div className="session-actions">{!item.focused&&<button disabled={current.busy||current.uncertain} onClick={()=>setConfirm({operation:'join',item})}>加入并切换到此话题</button>}{item.participation==='joined'&&<button disabled={current.busy||current.uncertain} onClick={()=>setConfirm({operation:'leave',item})}>退出话题</button>}{item.owner&&<><button disabled={current.busy||current.uncertain} onClick={()=>setConfirm({operation:'rename',item,value:item.title})}>更改名称</button><button disabled={current.busy||current.uncertain} onClick={()=>setConfirm({operation:'invite',item,value:''})}>邀请账号</button><button disabled={current.busy||current.uncertain} onClick={()=>setConfirm({operation:'close',item})}>关闭话题</button></>}</div>}
  </li>)}</ul>
  {confirm&&<div role="group" aria-label="确认话题操作"><p>{confirm.operation==='join'?'加入后，本会话的新消息将对参与者可见；原来话题的参与会结束。':confirm.operation==='leave'?'退出后，本人的话题贡献不再被共享召回。':confirm.operation==='rename'?'为本话题设置新名称。':confirm.operation==='invite'?'受邀账号仍需自行确认加入，邀请不会授予工具权限。':'关闭后所有成员停止参与，原始消息和历史仍保留。'}</p>
   {['rename','invite'].includes(confirm.operation)&&<label>{confirm.operation==='rename'?'话题名称':'受邀账号（每行一位）'}<textarea maxLength={confirm.operation==='rename'?100:1200} value={confirm.value??''} onChange={e=>setConfirm(s=>({...s,value:e.target.value}))}/></label>}
   <button disabled={current.busy||current.uncertain||(['rename','invite'].includes(confirm.operation)&&!confirm.value?.trim())} onClick={()=>execute(confirm.operation,confirm.item,confirm.operation==='rename'?{title:confirm.value}:confirm.operation==='invite'?{invitees:confirm.value.split(/\s+/).filter(Boolean)}:{})}>确认{({join:'加入',leave:'退出',rename:'更名',invite:'邀请',close:'关闭'})[confirm.operation]}</button><button onClick={()=>setConfirm(null)}>取消</button></div>}
  <h3>当前会话摘要</h3><p>自动整理原文摘录，保留作者与来源；截断内容不是完整原文，旧回复也不等于已核验事实。</p>
  {current.projection?<><p>{current.projection.scope==='shared-topic'?'共享话题':'私人会话'} · {current.projection.sourceCount} 条来源</p><ol>{[...current.projection.summary.items,...current.projection.recent].map(i=><li key={i.interactionId}><strong>{i.author}</strong><p>{i.request.text}{i.request.truncated?'…':''}</p><p>{i.reply.text}{i.reply.truncated?'…':''}</p><details><summary>来源</summary><code>{i.source.recordId}</code><br/><code>{i.source.contentSha256}</code></details></li>)}</ol></>:<p>暂无当前可用摘要；话题变化后，请发送一条新消息再查看。</p>}
 </section>;
}
