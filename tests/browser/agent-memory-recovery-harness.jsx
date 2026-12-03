import React,{useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import AgentMemoryManager from '../../packages/platform-client/src/AgentMemoryManager.jsx';

// Disposable UI-only server fixture: receipts are keyed by request ID, and
// acknowledged revisions cannot be applied twice. No live API/model is used.
const params=new URLSearchParams(location.search),mode=params.get('mode')??'lost',operation=params.get('operation')??'propose';
const clone=x=>structuredClone(x),stores=new Map(),commands=[],reads=[];
const interactionId=owner=>owner==='甲'?'11111111-1111-4111-8111-111111111111':'22222222-2222-4222-8222-222222222222';
const store=owner=>{
 if(!stores.has(owner))stores.set(owner,{items:owner==='甲'&&operation!=='propose'?[{memoryId:'33333333-3333-4333-8333-333333333333',kind:'preference',state:operation==='confirm'?'proposed':'active',revision:1,value:'我喜欢简短回答'}]:[],receipts:new Map(),failures:0,refreshFailures:0});
 return stores.get(owner);
};
window.memoryRecovery={snapshot:()=>({commands:clone(commands),reads:clone(reads),stores:Object.fromEntries([...stores].map(([owner,s])=>[owner,clone(s.items)]))})};
function Harness(){
 const [owner,setOwner]=useState('甲');
 const api=useMemo(()=>({
  async getAgentMemoryWorkspace(scope){
   reads.push({owner,scope:clone(scope)});const s=store(owner);
   if(s.refreshFailures){s.refreshFailures--;throw Object.assign(Error('workspace response unavailable'),{status:503});}
   return{data:{items:clone(s.items),sources:[],declaration:{interactionId:interactionId(owner),text:owner==='甲'?'我喜欢简短回答，也喜欢详细回答':'乙的独立消息'},limits:{conversationTurns:4,research:20,editorial:200}}};
  },
  async explainAgentMemory(){return{data:{fixture:true}};},
  async executeAgentMemoryCommand(scope,command){
   commands.push({owner,scope:clone(scope),command:clone(command)});
   await new Promise(r=>setTimeout(r,mode==='identity'?250:30));
   const s=store(owner);
   if(scope.interactionId!==interactionId(owner))throw Object.assign(Error('wrong scope'),{status:403});
   if(mode==='reject'&&!s.failures++){throw Object.assign(Error('revision conflict'),{status:409,code:'AGENT_MEMORY_REVISION_CONFLICT'});}
   if(mode==='not-dispatched'&&!s.failures++)throw Object.assign(Error('unavailable before dispatch'),{status:503});
   if(mode==='denied-recheck'&&s.failures)throw Object.assign(Error('authority unavailable during reconciliation'),{status:403});
   if(!s.receipts.has(command.requestId)){
    let item=s.items.find(i=>i.memoryId===command.memoryId);
    if((item?.revision??0)!==command.expectedRevision)throw Object.assign(Error('stale revision'),{status:409,code:'AGENT_MEMORY_REVISION_CONFLICT'});
    if(command.operation==='propose'){item={memoryId:crypto.randomUUID(),kind:'preference',state:'proposed',revision:1,value:command.value};s.items.push(item);}
    else{item.revision++;if(command.operation==='correct'){item.value=command.value;item.state='proposed';}else item.state=({confirm:'active',revoke:'revoked',forget:'forgotten'})[command.operation];}
    s.receipts.set(command.requestId,{memoryId:item.memoryId,appliedRevision:item.revision});
   }
   const failures=mode==='lost-twice'?2:['lost','network','identity','denied-recheck'].includes(mode)?1:0;
   if(s.failures++<failures)throw Object.assign(Error('write committed, response lost'),mode==='network'?{}:{status:503});
   if(mode==='refresh'&&s.failures===1)s.refreshFailures=1;
   return{data:clone(s.receipts.get(command.requestId))};
  },
 }),[owner]);
 return <main><label>测试账号<select value={owner} onChange={e=>setOwner(e.target.value)}><option>甲</option><option>乙</option></select></label><AgentMemoryManager api={api} owner={owner} scope={{scope:'conversation',interactionId:interactionId(owner)}}/></main>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
