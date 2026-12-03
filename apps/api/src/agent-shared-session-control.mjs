import {interactionId} from './agent-interaction-contracts.mjs';
import {parseSessionControl} from './agent-shared-session-contracts.mjs';
import {memoryFail} from './agent-memory-readonly-contracts.mjs';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
const help='共享会话：\n会话 创建：话题名称\n会话 列表\n会话 加入 话题UUID/当前版本\n会话 退出 话题UUID/当前版本\n会话 关闭 话题UUID/当前版本\n加入只共享之后的新消息，仍需真实 @；退出停止共享召回，不删除历史，不增加工具权限。';
const access=row=>({origin:row.origin_json,interactionId:row.id});
const command=row=>{const p=parseSessionControl(row.input_json.message);return{schemaVersion:'agent-session-command-v1',requestId:interactionId([row.id,'session-control']),...p,...(p.operation==='create'?{expectedRevision:0}:{})};};
const ack=r=>'会话操作已记录：'+r.operation+'\n'+r.sessionId+'/'+r.revision+'\n原权限、预算和历史保持不变。';
const listing=view=>view.items.map(i=>i.title+'：'+i.sessionId+'/'+i.revision+'（'+i.state+'，'+i.participation+'）').join('\n')||'当前没有可见的共享会话。';
export function createSharedSessionControl({sessions}){
 return Object.freeze({async execute(row){
  const p=parseSessionControl(row.input_json.message);if(!p)return null;
  if(['list','help'].includes(p.operation)){const view=await sessions.list(access(row));return{reply:p.operation==='help'?help:listing(view),sessionControl:{schemaVersion:'agent-session-control-v1',viewSha256:stableHash(view)}};}
  const c=command(row),receipt=await sessions.execute(access(row),c);return{reply:ack(receipt),sessionControl:{schemaVersion:'agent-session-control-v1',command:c,receipt}};
 },async validate(row,result){
  const p=parseSessionControl(row.input_json.message),proof=result?.sessionControl;
  if(!p||proof?.schemaVersion!=='agent-session-control-v1')memoryFail('AGENT_SESSION_RECEIPT_INVALID',403);
  if(['list','help'].includes(p.operation)){const view=await sessions.list(access(row));if(proof.viewSha256!==stableHash(view)||result.reply!==(p.operation==='help'?help:listing(view)))memoryFail('AGENT_SESSION_SOURCE_CHANGED',409);return true;}
  const c=command(row);if(stableHash(c)!==stableHash(proof.command)||result.reply!==ack(proof.receipt))memoryFail('AGENT_SESSION_RECEIPT_INVALID',403);
  return sessions.verifyReceipt(access(row),c,proof.receipt);
 },async validateFailure(row){if(!parseSessionControl(row.input_json.message)||row.state!=='failed'||row.run_id||!/^AGENT_SESSION_[A-Z0-9_]+$/.test(row.error_code??''))memoryFail('AGENT_SESSION_RECEIPT_INVALID',403);await sessions.access(access(row));return true;}
 });
}
