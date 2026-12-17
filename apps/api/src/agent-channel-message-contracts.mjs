import {QQ_PRIVATE_SCOPE} from '../../../shared/qq-capability-access.mjs';
import { normalizeInteractionOrigin } from './agent-interaction-contracts.mjs';
import { memoryExact, memoryFail } from './agent-memory-readonly-contracts.mjs';
import {normalizeModeBinding} from './agent-plugins/banter/contracts.mjs';

export const nativeMessageId = value => typeof value === 'string' && /^-?(0|[1-9][0-9]{0,15})$/.test(value)
  && Number.isSafeInteger(Number(value)) && String(Number(value)) === value;

function normalizeSource(originValue, source,allowProbe=false) {
  const origin = normalizeInteractionOrigin(originValue);
  const natural=source?.schemaVersion==='qq-message-source-v3',probe=source?.schemaVersion==='qq-message-probe-v1';
  if(probe&&!allowProbe)memoryFail('AGENT_CHANNEL_SOURCE_INVALID');
  if (origin.channel !== 'qq' || !memoryExact(source, ['schemaVersion', 'botId', 'groupId', 'userId', 'messageId', 'mentions', 'replyMessageId',...(natural?['modeBinding']:[])])
    || !['qq-message-source-v2','qq-message-source-v3','qq-message-probe-v1'].includes(source.schemaVersion) || source.botId !== origin.botId || source.groupId !== origin.groupId
    || source.userId !== origin.actorRef || source.messageId !== origin.eventRef || !nativeMessageId(source.messageId)
    || !Array.isArray(source.mentions) || source.mentions.length < (natural||probe||origin.groupId===QQ_PRIVATE_SCOPE?0:1) || source.mentions.length > 32
    || source.mentions.some(id => typeof id !== 'string' || !/^[1-9][0-9]{4,15}$/.test(id) || !Number.isSafeInteger(Number(id)))
    || (!natural&&!probe&&origin.groupId!==QQ_PRIVATE_SCOPE&&!source.mentions.includes(origin.botId)) || ((natural||probe)&&source.mentions.some(id=>id!==origin.botId)) || new Set(source.mentions).size !== source.mentions.length
    || (source.replyMessageId !== null && !nativeMessageId(source.replyMessageId))) memoryFail('AGENT_CHANNEL_SOURCE_INVALID');
  if(natural)normalizeModeBinding(source.modeBinding);
  return structuredClone(source);
}
export const normalizeQQMessageSource=(origin,source)=>normalizeSource(origin,source);
export function normalizeQQMessageProbe(origin,source){if(source?.schemaVersion!=='qq-message-probe-v1')memoryFail('AGENT_MODE_PROBE_INVALID');return normalizeSource(origin,source,true);}

export function normalizeChannelReferenceResolution(source, value, replyTo) {
  if (!source?.replyMessageId) {
    if (value != null || replyTo != null) memoryFail('AGENT_CHANNEL_REFERENCE_INVALID');
    return null;
  }
  if (!memoryExact(value, ['state', 'reason', 'nativeMessageId', 'sourceValueSha256']) || !['resolved', 'missing', 'forbidden', 'expired'].includes(value.state)
    || value.nativeMessageId !== source.replyMessageId || typeof value.reason !== 'string' || !/^[a-z][a-z-]{1,80}$/.test(value.reason)
    || (value.state === 'resolved' ? !replyTo || !/^[a-f0-9]{64}$/.test(value.sourceValueSha256 ?? '') : replyTo != null || value.sourceValueSha256 !== undefined)) memoryFail('AGENT_CHANNEL_REFERENCE_INVALID');
  return structuredClone(value);
}
