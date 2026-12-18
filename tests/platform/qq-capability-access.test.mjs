import assert from 'node:assert/strict';
import test from 'node:test';
import { allowsQQCapability, normalizeQQAccess, qqRowAllowed } from '../../shared/qq-capability-access.mjs';
import { parseInbound } from '../../apps/qq-channel/src/config.mjs';
import { parseInboundWithContext } from '../../apps/qq-channel/src/message-context.mjs';
import { OneBotGateway } from '../../apps/qq-channel/src/onebot.mjs';
import { normalizeInteractionOrigin } from '../../apps/api/src/agent-interaction-contracts.mjs';
import { normalizeQQMessageSource } from '../../apps/api/src/agent-channel-message-contracts.mjs';
import { createAgentInteractionService } from '../../apps/api/src/agent-interaction-service.mjs';
import { buildQQSettings, qqForm } from '../../packages/platform-client/src/qq-admin-settings.mjs';

const botId = '100001', oldUser = '100002', visitor = '100003', oldGroup = '100010', newGroup = '100011';
const agentId = '10000000-0000-4000-8000-000000000001';
const legacy = { agentId, enabled: true, botId, groupId: oldGroup, allowedUsers: [oldUser], maxInputBytes: 2000,
  dailyCalls: 20, dailyTokens: 100000, userDailyCalls: 10, userMinuteMessages: 3, groupMinuteMessages: 10 };
const rule = (capability, groupId, mode, users = []) => ({ capability, groupId, mode, users });
const access = {
  groups: [rule('article-submissions', newGroup, 'all'), rule('github', newGroup, 'selected', [visitor]),
    rule('conversation', newGroup, 'closed'), rule('banter', oldGroup, 'closed')],
  privateUsers: [visitor],
};
const groupMessage = (user, group, text) => ({
  post_type: 'message', message_type: 'group', self_id: Number(botId), user_id: Number(user), group_id: Number(group), message_id: 123,
  message: [{ type: 'at', data: { qq: botId } }, { type: 'text', data: { text } }],
});
const directMessage = (user, text) => ({
  post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: Number(botId), user_id: Number(user), message_id: 124,
  message: [{ type: 'text', data: { text } }],
});
const origin = (user, group, capability) => ({
  channel: 'qq', actorRef: user, botId, groupId: group, conversationRef: [botId, group, user].join(':'), eventRef: '124',
  ...(capability ? { capability } : {}),
});

test('pausing Word intake applies to every group and private submissions while other capabilities remain available', () => {
  const policy = { ...legacy, access, articleIntakePaused: true };
  assert.equal(allowsQQCapability(policy, 'article-submissions', newGroup, visitor), false);
  assert.equal(allowsQQCapability(policy, 'article-submissions', 'private', visitor), false);
  assert.equal(allowsQQCapability(policy, 'github', newGroup, visitor), true);
  assert.equal(allowsQQCapability(policy, 'conversation', oldGroup, oldUser), true);
  assert.equal(allowsQQCapability(policy, 'conversation', 'private', visitor), true);
  const resumed = { ...policy, articleIntakePaused: false };
  assert.equal(allowsQQCapability(resumed, 'article-submissions', newGroup, visitor), true);
  assert.equal(allowsQQCapability(resumed, 'article-submissions', 'private', visitor), true);
  const selected = { ...resumed, access: { ...access, groups: [rule('article-submissions', newGroup, 'selected', [visitor])] } };
  assert.equal(allowsQQCapability(selected, 'article-submissions', newGroup, visitor), true);
  assert.equal(allowsQQCapability(selected, 'article-submissions', newGroup, oldUser), false);
});

test('group access applies per plugin and group while older settings retain their permissions', () => {
  const policy = { ...legacy, access };
  assert.equal(allowsQQCapability(policy,'article-submissions',newGroup,visitor),true);
  assert.equal(parseInbound(policy,groupMessage(visitor,newGroup,'你好')),null);
  assert.equal(parseInbound(policy,groupMessage(visitor,newGroup,'GitHub：找一个仓库')).capability,'github');
  assert.equal(parseInbound(policy,groupMessage(oldUser,newGroup,'GitHub：找一个仓库')),null);
  assert.equal(parseInbound(policy,groupMessage(oldUser,oldGroup,'开启斗嘴')),null);
  assert.equal(parseInbound(policy,groupMessage(oldUser,oldGroup,'你好')).text,'你好');
  assert.equal(parseInbound(legacy,groupMessage(oldUser,oldGroup,'开启斗嘴')).text,'开启斗嘴');
  assert.equal(qqRowAllowed(policy,{user_id:visitor,origin_group_id:newGroup,capability:'github'}),true);
  assert.equal(qqRowAllowed({...policy,access:{...access,groups:[]}}, {user_id:visitor,origin_group_id:newGroup,capability:'github'}),false);
});

test('private allowlist does not inherit group access, does not require mention and uses only direct reply transport', async () => {
  const policy = {...legacy,access};
  assert.equal(parseInbound(policy,directMessage(oldUser,'你好')),null);
  assert.equal(parseInbound(policy,{...directMessage(visitor,'你好'),group_id:Number(oldGroup)}),null);
  assert.equal(parseInbound(policy,{...directMessage(visitor,'你好'),sub_type:'group'}),null);
  const inbound = parseInboundWithContext(policy,directMessage(visitor,'你好'));
  assert.equal(inbound.scope,'private');
  assert.deepEqual(inbound.channelSource.mentions,[]);
  assert.equal(normalizeQQMessageSource(origin(visitor,'private'),inbound.channelSource).groupId,'private');
  assert.throws(()=>normalizeQQMessageSource(origin(visitor,newGroup),inbound.channelSource),{code:'AGENT_CHANNEL_SOURCE_INVALID'});
  assert.throws(()=>normalizeInteractionOrigin({...origin(visitor,'private'),conversationRef:origin(visitor,newGroup).conversationRef}),{code:'AGENT_INTERACTION_ORIGIN'});
  const gateway=new OneBotGateway(policy,{});
  gateway.request=async(action,params)=>({action,params});
  const sent=await gateway.send({origin_group_id:'private',user_id:visitor,message_id:'124',reply:'私聊回复'});
  assert.equal(sent.action,'send_private_msg');
  assert.equal(sent.params.user_id,Number(visitor));
  assert.equal(Object.hasOwn(sent.params,'group_id'),false);
  assert.ok(sent.params.message.every(part=>part.type!=='at'));
});

test('API hides disallowed GitHub tools, rechecks grants on execution and keeps operator privileges separate', async () => {
  let policy={...legacy,access};
  let tasks=0;
  const service=createAgentInteractionService({
    agentId,readQQPolicy:async()=>policy,
    repository:{agent:async()=>({id:agentId}),principal:async()=>({owner:false,canInvoke:false}),
      researchContext:async()=>null,attachTask:async(_row,spec)=>({kind:spec.kind,id:String(++tasks),state:'queued'})},
  });
  const row = sender=>({channel:'qq',origin_json:sender,input_json:{message:'GitHub：看看这个项目'}});
  const group=await service.tools(row(origin(visitor,newGroup,'github')));
  const repositoryUrl='https://github.com/owner/project';
  assert.ok(group.descriptions.some(tool=>tool.name==='github_answer_question'));
  await assert.rejects(group.execute(null,'github_write_article',{topic:'介绍这个项目',repositoryUrl}),{code:'AGENT_INTERACTION_INVOKE_DENIED'});
  assert.equal((await group.execute(null,'github_answer_question',{question:'如何实现？',repositoryUrl})).task.kind,'github-question');
  policy={...policy,access:{...access,groups:[...access.groups,rule('github',oldGroup,'closed')]}};
  const ordinary=await service.tools(row(origin(oldUser,oldGroup)));
  assert.ok(ordinary.descriptions.every(tool=>!tool.name.startsWith('github_')));
  await assert.rejects(ordinary.execute(null,'github_answer_question',{question:'如何实现？',repositoryUrl}),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
  const privateTools=await service.tools(row(origin(visitor,'private')));
  assert.equal((await privateTools.execute(null,'github_write_article',{topic:'介绍这个项目',repositoryUrl,publication:'draft'})).task.kind,'github-article');
  policy={...policy,access:{...access,privateUsers:[],groups:[]}};
  await assert.rejects(privateTools.execute(null,'github_answer_question',{question:'如何实现？',repositoryUrl}),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
  await assert.rejects(group.execute(null,'github_answer_question',{question:'如何实现？',repositoryUrl}),{code:'AGENT_INTERACTION_CHANNEL_DENIED'});
  assert.equal(tasks,2);
});

test('management form preserves old policy and rejects duplicate rules, unsafe IDs and implicit all-user selection', () => {
  assert.equal(Object.hasOwn(buildQQSettings(qqForm(legacy)),'access'),false);
  assert.deepEqual(buildQQSettings(qqForm({...legacy,access})).access,access);
  assert.throws(()=>normalizeQQAccess({...access,groups:[access.groups[0],access.groups[0]]}),{code:'QQ_CONTROL_INPUT'});
  assert.throws(()=>normalizeQQAccess({...access,privateUsers:[botId]},botId),{code:'QQ_CONTROL_INPUT'});
  assert.throws(()=>normalizeQQAccess({...access,privateUsers:['9999999999999999']}),{code:'QQ_CONTROL_INPUT'});
  assert.throws(()=>normalizeQQAccess({...access,groups:[rule('github',newGroup,'selected')]}),{code:'QQ_CONTROL_INPUT'});
});
