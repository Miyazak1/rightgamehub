import {interactionId} from './agent-interaction-contracts.mjs';
import {memoryFail} from './agent-memory-readonly-contracts.mjs';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';

const help='记忆管理：\n记忆 设置：我希望回答简短\n记忆 设置 有效60秒：我希望回答简短\n记忆 列表\n记忆 确认 编号/版本\n记忆 更正 编号/版本：新的偏好\n记忆 撤回 编号/版本\n记忆 停止召回 编号/版本\n设置或更正后需本人另发确认；编号和版本以回执为准。原历史不删除，不跨账号或群共享。';
export function parseMemoryChatControl(text){
 if(typeof text!=='string'||!/^记忆(?:\s|$)/u.test(text))return null;
 const input=text.trim();if(input==='记忆'||input==='记忆 帮助')return{kind:'help'};
 if(input==='记忆 列表')return{kind:'list'};
 let m=input.match(/^记忆 设置(?: 有效([1-9][0-9]{0,7})秒)?[：:]([\s\S]+)$/u);
 if(m)return value({kind:'command',operation:'propose',seconds:m[1]?Number(m[1]):null,value:m[2].trim()});
 m=input.match(/^记忆 (确认|撤回|停止召回) ([a-f0-9]{8})\/([1-9][0-9]{0,8})$/u);
 if(m)return{kind:'command',operation:{确认:'confirm',撤回:'revoke',停止召回:'forget'}[m[1]],prefix:m[2],revision:Number(m[3])};
 m=input.match(/^记忆 更正 ([a-f0-9]{8})\/([1-9][0-9]{0,8})(?: 有效([1-9][0-9]{0,7})秒)?[：:]([\s\S]+)$/u);
 if(m)return value({kind:'command',operation:'correct',prefix:m[1],revision:Number(m[2]),seconds:m[3]?Number(m[3]):null,value:m[4].trim()});
 return{kind:'help'};
}
function value(parsed){return!parsed.value||Buffer.byteLength(parsed.value)>2000||parsed.seconds>31536000?{kind:'help'}:parsed;}
const token=r=>r.memoryId.slice(0,8)+'/'+(r.revision??r.appliedRevision);
const acknowledgement=(p,r)=>p.operation==='propose'||p.operation==='correct'
 ?'偏好待确认：'+p.value+'\n编号/版本：'+token(r)+'\n如确认，请另发“记忆 确认 '+token(r)+'”。'
 :({confirm:'偏好已确认',revoke:'偏好已撤回',forget:'偏好已停止召回'}[p.operation])+'：'+token(r)+'。原历史保留。';
const listing=view=>{
 const items=view.items.filter(x=>x.kind==='preference'),lines=[];let bytes=0;
 for(const x of items.slice(0,10)){const line=token(x)+' · '+x.state+(x.expiresAt?' · 到期 '+x.expiresAt:'')+(x.value?' · '+x.value:'');if(bytes+Buffer.byteLength(line)>6500)break;lines.push(line);bytes+=Buffer.byteLength(line)+1;}
 return items.length?'本会话记忆（显示'+lines.length+'项，共'+items.length+'项）：\n'+lines.join('\n'):'本会话暂无已保存偏好。';
};
export function createMemoryChatControl({memory}){
 const access=row=>({origin:row.origin_json,interactionId:row.id});
 async function commandFor(row,p){
  const command={schemaVersion:'agent-memory-command-v1',requestId:interactionId([row.id,'memory-chat-control-v1']),operation:p.operation,expectedRevision:p.revision??0};
  if(p.operation!=='propose'){
   const matches=(await memory.list(access(row))).items.filter(x=>x.kind==='preference'&&x.memoryId.startsWith(p.prefix));
   if(matches.length!==1)memoryFail('AGENT_MEMORY_NOT_FOUND',404);command.memoryId=matches[0].memoryId;
  }
  if(p.value){command.value=p.value;command.sourceInteractionId=row.id;command.expiresAt=p.seconds?new Date(new Date(row.created_at).getTime()+p.seconds*1000).toISOString():null;}
  return command;
 }
 return Object.freeze({
  async execute(row){
   const p=parseMemoryChatControl(row.input_json.message);if(!p)return null;
   if(p.kind==='command'){
    const command=await commandFor(row,p),receipt=await memory.execute(access(row),command);
    return{reply:acknowledgement(p,receipt),memoryControl:{schemaVersion:'agent-memory-chat-control-v1',command,receipt}};
   }
   const view=await memory.list(access(row));return{reply:p.kind==='help'?help:listing(view),memoryControl:{schemaVersion:'agent-memory-chat-control-v1',revisionToken:view.revisionToken}};
  },
  async validate(row,result){
   const p=parseMemoryChatControl(row.input_json.message),proof=result?.memoryControl;
   if(!p||proof?.schemaVersion!=='agent-memory-chat-control-v1')memoryFail('AGENT_MEMORY_RECEIPT_INVALID',403);
   if(p.kind==='command'){
    const expected=await commandFor(row,p);if(stableHash(expected)!==stableHash(proof.command)||result.reply!==acknowledgement(p,proof.receipt))memoryFail('AGENT_MEMORY_RECEIPT_INVALID',403);
    return memory.verifyReceipt(access(row),proof.command,proof.receipt);
   }
   const view=await memory.list(access(row));if(view.revisionToken!==proof.revisionToken||result.reply!==(p.kind==='help'?help:listing(view)))memoryFail('AGENT_MEMORY_SOURCE_CHANGED',409);
   return true;
  },
  async validateFailure(row){
   if(!parseMemoryChatControl(row.input_json.message)||row.state!=='failed'||row.run_id||!/^AGENT_MEMORY_[A-Z0-9_]+$/.test(row.error_code??''))memoryFail('AGENT_MEMORY_RECEIPT_INVALID',403);
   await memory.binding(access(row));return true;
  },
 });
}
