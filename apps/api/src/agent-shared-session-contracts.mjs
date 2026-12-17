import {QQ_PRIVATE_SCOPE} from '../../../shared/qq-capability-access.mjs';
import {normalizeInteractionOrigin,interactionUuid} from './agent-interaction-contracts.mjs';
import {memoryExact,memoryFail} from './agent-memory-readonly-contracts.mjs';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';
export const SESSION_LIMITS=Object.freeze({members:20,openSessions:20,commandsPerMinute:20,commandsPerDay:200,maxAgeSeconds:600,maxTurns:30,recentTurns:6,summaryBytes:16000,cacheVersions:128,maxLifetimeSeconds:86400});
export function sessionSpace(raw){const o=normalizeInteractionOrigin(raw),space=o.channel==='qq'?{channel:'qq',botId:o.botId,groupId:o.groupId,...(o.groupId===QQ_PRIVATE_SCOPE?{actorRef:o.actorRef}:{})}:{channel:'web'};return{origin:o,space,key:stableHash(space)};}
export function normalizeSessionCommand(value){
 if(!memoryExact(value,['schemaVersion','requestId','operation','sessionId','expectedRevision','title','invitees','lifetimeSeconds'])||value.schemaVersion!=='agent-session-command-v1'||!interactionUuid(value.requestId)
  ||!['create','join','leave','close','rename','invite'].includes(value.operation))memoryFail('AGENT_SESSION_COMMAND_INVALID');
 const c=structuredClone(value),create=c.operation==='create';
 if(!Number.isSafeInteger(c.expectedRevision)||c.expectedRevision<(create?0:1)||(create?c.expectedRevision!==0||c.sessionId!==undefined:!interactionUuid(c.sessionId)))memoryFail('AGENT_SESSION_COMMAND_INVALID');
 if(['create','rename'].includes(c.operation)?typeof c.title!=='string'||!c.title.trim()||Buffer.byteLength(c.title)>320||/[\x00-\x1f]/u.test(c.title):c.title!==undefined)memoryFail('AGENT_SESSION_COMMAND_INVALID');
 if(['create','invite'].includes(c.operation)){
  if(c.invitees!==undefined&&(!Array.isArray(c.invitees)||c.invitees.length>19||new Set(c.invitees).size!==c.invitees.length||c.invitees.some(x=>typeof x!=='string'||x.length>128)))memoryFail('AGENT_SESSION_COMMAND_INVALID');
 }else if(c.invitees!==undefined)memoryFail('AGENT_SESSION_COMMAND_INVALID');
 if(create){c.lifetimeSeconds??=3600;if(!Number.isSafeInteger(c.lifetimeSeconds)||c.lifetimeSeconds<60||c.lifetimeSeconds>SESSION_LIMITS.maxLifetimeSeconds)memoryFail('AGENT_SESSION_COMMAND_INVALID');}
 else if(c.lifetimeSeconds!==undefined)memoryFail('AGENT_SESSION_COMMAND_INVALID');
 return c;
}
export function parseSessionControl(text){
 if(typeof text!=='string'||!/^会话(?:\s|$)/u.test(text))return null;
 if(text==='会话 列表'||text==='会话 帮助')return{operation:text==='会话 列表'?'list':'help'};
 let m=text.match(/^会话 创建[：:]([^\r\n]{1,160})$/u);if(m)return{operation:'create',title:m[1].trim()};
 m=text.match(/^会话 (加入|退出|关闭) ([a-f0-9-]{36})\/([1-9][0-9]{0,8})$/u);
 if(m&&interactionUuid(m[2]))return{operation:({'加入':'join','退出':'leave','关闭':'close'})[m[1]],sessionId:m[2],expectedRevision:Number(m[3])};
 memoryFail('AGENT_SESSION_COMMAND_INVALID');
}
export function normalizeSessionBinding(value){
 if(!memoryExact(value,['schemaVersion','sessionId','sessionRevision','memberRevision'])||value.schemaVersion!=='agent-session-binding-v1'||!interactionUuid(value.sessionId)
  ||!Number.isSafeInteger(value.sessionRevision)||value.sessionRevision<1||!Number.isSafeInteger(value.memberRevision)||value.memberRevision<1)memoryFail('AGENT_SESSION_BINDING_INVALID');
 return structuredClone(value);
}
