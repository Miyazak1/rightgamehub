import {memoryExact,memoryFail,freezeMemory} from '../../agent-memory-readonly-contracts.mjs';
import {interactionUuid} from '../../agent-interaction-contracts.mjs';

export const BANTER_PLUGIN=Object.freeze({id:'mooyu.banter',version:'1.0.0'});
export const BANTER_LIMITS=Object.freeze({lifetimeSeconds:600,idleSeconds:90,turns:24,inputBytes:1200,replyBytes:1200,providerCalls:1,outputTokens:256,wallClockSeconds:40});
// Only the author's current, unquoted text is passed here. Quotes and history
// remain Context Service data and cannot start, join or stop a mode.
export function parseBanterControl(text){
 if(typeof text!=='string')return null;
 const t=text.trim();
 if(/^(?:开启|开始|进入)(?:斗嘴|对喷)(?:模式)?[。！!]?$/u.test(t))return{operation:'start'};
 if(/^(?:我也来|我来接招|加入斗嘴|接招)[。！!]?$/u.test(t))return{operation:'join'};
 if(/^(?:停嘴|收手|不玩了|退出斗嘴|停止斗嘴|关闭斗嘴)[。！!]?$/u.test(t))return{operation:'stop'};
 if(/^(?:斗嘴|对喷) (?:状态|帮助)$/u.test(t))return{operation:'status'};
 return null;
}
export function normalizeModeBinding(value){
 if(!memoryExact(value,['schemaVersion','plugin','sessionId','revision'])||value.schemaVersion!=='agent-mode-binding-v1'||!memoryExact(value.plugin,['id','version'])||value.plugin.id!==BANTER_PLUGIN.id||value.plugin.version!==BANTER_PLUGIN.version||!interactionUuid(value.sessionId)||!Number.isSafeInteger(value.revision)||value.revision<1)memoryFail('AGENT_MODE_BINDING_INVALID');
 return freezeMemory(structuredClone(value));
}
export function isOrdinaryRequest(text){
 return typeof text==='string'&&/^(?:记忆(?:\s|$)|会话(?:\s|$)|(?:请)?(?:帮我)?(?:搜索|研究|查询|写文章|写一篇|生成文章|查看任务|查看文章|打开工具|打开游戏|进入学习))/u.test(text.trim());
}
export function naturalBanterDecision({text,participant,active,ageSeconds,turns,mentions=[],botId,replyMessageId=null}){
 if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>BANTER_LIMITS.inputBytes||!Array.isArray(mentions)||mentions.some(id=>id!==botId)||isOrdinaryRequest(text))return false;
 if(!active||!participant||!Number.isFinite(ageSeconds)||ageSeconds<0||ageSeconds>BANTER_LIMITS.idleSeconds||!Number.isSafeInteger(turns)||turns<0||turns>=BANTER_LIMITS.turns)return false;
 // A quote identifies a source, never another participant's admission. Its
 // actual source is separately resolved and reauthorized by the common service.
 return replyMessageId===null||typeof replyMessageId==='string';
}
export const BANTER_STYLE=Object.freeze({schemaVersion:'agent-presentation-style-v1',plugin:BANTER_PLUGIN,
 instruction:'当前是用户本人参加的轻松斗嘴游戏。你仍然是同一个小墨鱼。用简短机灵的反问、双关和夸张回应观点，争取在表达上占上风，保留幽默和退路。斗嘴语气仅为默认表达，不覆盖当前用户明确指定的回答内容和格式；本轮要求只回复指定字词、只返回数字或摘取引用原文时，严格只给所要求的内容，不追加调侃、称呼、说明或标点，不为角色效果改写引用原文。此格式优先级不改变系统安全、权限和来源限制。只对当前参与者及可访问的话题接话，不牵连旁观者，不编造个人事实，不拿隐私、身份、疾病或脆弱经历攻击人，不威胁或鼓动围攻。听到停嘴由服务端结束；不得声称已改变权限、记忆、预算或执行了工具。本模式不调用工具；明确研究或管理请求交回普通入口。只给一小段回复，控制在一百八十个汉字以内。'});
