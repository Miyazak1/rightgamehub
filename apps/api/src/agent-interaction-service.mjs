import {allowsQQCapability,QQ_PRIVATE_SCOPE} from '../../../shared/qq-capability-access.mjs';
import {normalizeInteractionInput,normalizeInteractionOrigin,
 interactionFail,interactionUuid,INTERACTION_GITHUB_TOOLS} from './agent-interaction-contracts.mjs';
import {createBuiltinAgentPluginHost} from './agent-plugin-catalog.mjs';
import {renderAgentArticlePage} from './agent-article-images.mjs';
import {refreshTaskReceipt,checkTaskReply,taskStateReply,taskReplyNeedsCheck} from './agent-interaction-task-receipts.mjs';
import {AsyncLocalStorage} from 'node:async_hooks';
import {stableHash} from './researcher-qa-protocol/stable-json.mjs';

const replies={queued:'已收到消息，正在交给小墨鱼处理。',running:'小墨鱼正在处理这条请求。',waiting:'任务已保留，正在等待执行条件恢复。',failed:'这次请求未能完成，请在后台查看状态或稍后重试。','needs-review':'任务结果需要核对，已保留记录。'};
export function createAgentInteractionService({repository,agentId,readQQPolicy,pluginHost=createBuiltinAgentPluginHost()}){
 if(!interactionUuid(agentId))interactionFail('AGENT_INTERACTION_CONFIG_REQUIRED',503);
 const policyReads=new AsyncLocalStorage();
 const fetchPolicy=async()=>{if(typeof readQQPolicy!=='function')interactionFail('AGENT_INTERACTION_QQ_UNAVAILABLE',503);try{return await readQQPolicy();}catch(error){interactionFail(error?.code==='QQ_CONTROL_RATE_LIMIT'?'AGENT_INTERACTION_QQ_POLICY_RATE_LIMITED':'AGENT_INTERACTION_QQ_UNAVAILABLE',503);}};
 const currentPolicy=()=>{const scope=policyReads.getStore();if(!scope)return fetchPolicy();scope.policy??=fetchPolicy();return scope.policy;};
 async function withAuthorizationSnapshot(action){
  if(typeof action!=='function')interactionFail('AGENT_INTERACTION_INPUT');
  if(policyReads.getStore())return action();
  const scope={};const result=await policyReads.run(scope,action);
  // Only one bounded validation phase shares the snapshot. Every completed
  // phase reads the signed policy again; no TTL cache or new grants exist.
  if(scope.policy&&stableHash(await scope.policy)!==stableHash(await fetchPolicy()))interactionFail('AGENT_CONTEXT_SOURCE_CHANGED',409);
  return result;
 }
 async function authorize(origin,{invoke=false,capability=origin.capability??'conversation'}={}){
  const agent=await repository.agent(agentId),principal=await repository.principal(agent,origin);
  if(origin.channel==='qq'){
   const policy=await currentPolicy();
   if(!policy||!Array.isArray(policy.allowedUsers))interactionFail('AGENT_INTERACTION_QQ_UNAVAILABLE',503);
   if(policy.agentId!==agentId||policy.botId!==origin.botId||!allowsQQCapability(policy,capability,origin.groupId,origin.actorRef))interactionFail('AGENT_INTERACTION_CHANNEL_DENIED',403);
  }
  if(invoke&&!principal.canInvoke&&!(origin.channel==='qq'&&origin.groupId===QQ_PRIVATE_SCOPE))interactionFail('AGENT_INTERACTION_INVOKE_DENIED',403);
  return {agent,principal};
 }
 async function view(row){
  const children=row.kind==='message'?await repository.children(row.id):[];
  return {id:row.id,agentId:row.agent_user_id,kind:row.kind,state:row.state,reply:row.result_json?.reply??replies[row.state]??replies.failed,
   errorCode:row.error_code??null,progress:await repository.progress(row),
   ...(row.result_json??{}),...(children.length?{task:{id:children[0].id,state:children[0].state,kind:children[0].kind}}:{})};
 }
 return {
  agentId,authorize,pluginHost,withAuthorizationSnapshot,
  async historicalReceipt(row,requestId){await authorize(row.origin_json,row.kind?.startsWith('github-')?{capability:'github'}:undefined);return refreshTaskReceipt(repository,row,requestId);},
  async articleImageAccess(rawOrigin,id){
   const origin=normalizeInteractionOrigin(rawOrigin);
   if(origin.channel!=='qq'||!interactionUuid(id))interactionFail('AGENT_INTERACTION_NOT_FOUND',404);
   const value=await this.status(origin,id);const row=await repository.get(id);await this.authorizeTask(row);
   if(row.kind!=='github-article'||row.state!=='completed'||!row.result_json?.articleRevisionId)interactionFail('AGENT_ARTICLE_IMAGE_NOT_AVAILABLE',404);
   return value;
  },
  async articleImage(rawOrigin,id,page){
   const value=await this.articleImageAccess(rawOrigin,id);
   const article=await repository.articleImageContent(agentId,value.articleId,value.articleRevisionId);
   if(!article)interactionFail('AGENT_ARTICLE_IMAGE_NOT_AVAILABLE',404);
   return renderAgentArticlePage({...article,publication_state:value.publicationState},page);
  },
  async authorizeTask(row){const policy=row.kind==='message'?{requiresInvoke:false}:pluginHost.taskPolicy(row);return authorize(row.origin_json,{invoke:policy.requiresInvoke,...(row.kind?.startsWith('github-')?{capability:'github'}:{})});},
  async capabilities(){const agent=await repository.agent(agentId),readiness=repository.readiness?await repository.readiness(agentId,{workflows:[{key:'agent.conversation.turn',version:2},...pluginHost.requiredWorkflows()]}):{ready:true};return {available:readiness.ready,reasonCode:readiness.code??null,mode:'agent',retention:'server-scoped',agent:{id:agent.id,displayName:agent.display_name},capabilities:['conversation',...pluginHost.publicCapabilities(),'agent-work'],plugins:pluginHost.status(),paperEnabled:false};},
  async receive(rawOrigin,rawInput){
   const origin=normalizeInteractionOrigin(rawOrigin),input=normalizeInteractionInput(rawInput);
   if(origin.channel==='web'&&origin.eventRef.toLowerCase()!==input.requestId)interactionFail('AGENT_INTERACTION_REQUEST_CONFLICT',409);
   if(origin.channel==='qq'&&input.context)interactionFail('AGENT_INTERACTION_CONTEXT',400);
   await authorize(origin);
   return view(await repository.accept({agentId,origin,input}));
  },
  async status(rawOrigin,id){
   const origin=normalizeInteractionOrigin(rawOrigin);if(!interactionUuid(id))interactionFail('AGENT_INTERACTION_INPUT');
   const row=await repository.get(id);
   await authorize(origin,row?.kind?.startsWith('github-')?{capability:'github'}:undefined);
   if(!row||row.agent_user_id!==agentId||row.channel!==origin.channel||row.actor_ref!==origin.actorRef
    ||(origin.channel==='qq'&&(row.conversation_ref!==origin.conversationRef||row.origin_json?.capability!==origin.capability)))interactionFail('AGENT_INTERACTION_NOT_FOUND',404);
   return view(row);
  },
  async tools(row,{platformTools=null,actor=null}={}){
   await authorize(row.origin_json);
   const githubAllowed=row.channel!=='qq'||allowsQQCapability(await currentPolicy(),'github',row.origin_json.groupId,row.origin_json.actorRef);
   const pluginTools=pluginHost.descriptions().filter(tool=>githubAllowed||!tool.name.startsWith('github_'));
   const descriptions=[...pluginTools,INTERACTION_GITHUB_TOOLS.find(t=>t.name==='get_agent_work'),...(row.channel==='web'&&platformTools?platformTools.descriptions.filter(t=>!row.input_json.messageV2?.sharedSession||t.name!=='get_my_learning_data'):[])];
   if(new Set(descriptions.map(d=>d.name)).size!==descriptions.length)interactionFail('AGENT_PLUGIN_EXPORT_COLLISION',503);
   const authorizeNamedTool=name=>authorize(row.origin_json,name.startsWith('github_')?{capability:'github'}:undefined);
   return {descriptions,async authorizeTool(name,args={}){
    await authorizeNamedTool(name);
    // Admission is read-only. It rechecks plugin availability and the original
    // participant permission before dispatch AND before returning an old receipt.
    const admitted=await pluginHost.admit(name,args,{row,repository});
    if(admitted?.task)await authorize(row.origin_json,{invoke:pluginHost.taskPolicy({...row,kind:admitted.task.kind,input_json:admitted.task}).requiresInvoke,capability:'github'});
   },async checkReply({reply,results}){if(!taskReplyNeedsCheck(reply))return {accepted:true};await authorize(row.origin_json);return checkTaskReply({reply,results,tasks:await repository.ownTasks(row)});},async execute(_ignored,name,args={}){
    if(row.channel==='qq')await authorizeNamedTool(name);
    const admitted=await pluginHost.admit(name,args,{row,repository});
    if(admitted){
     if(admitted.error)return admitted;
     const task=admitted.task;await authorize(row.origin_json,{invoke:pluginHost.taskPolicy({...row,kind:task.kind,input_json:task}).requiresInvoke,capability:'github'});
     const accepted=await repository.attachTask(row,task);
     return {name,result:{status:accepted.state,taskId:accepted.id,kind:accepted.kind},task:{id:accepted.id,kind:accepted.kind,state:accepted.state},reply:['queued','running','waiting'].includes(accepted.state)?'已交给小墨鱼处理，任务已保存，完成后会在当前会话回复。':taskStateReply(accepted)};
    }
    if(name==='get_agent_work'){
     if(Object.keys(args).some(k=>k!=='view')||!['articles','tasks'].includes(args.view))interactionFail('AGENT_INTERACTION_INPUT');
     return {name,result:args.view==='articles'?{articles:(await repository.publicArticles(agentId)).map(a=>({title:a.title,summary:a.summary,url:'/blog/'+encodeURIComponent(a.slug)}))}:{tasks:await repository.ownTasks(row)}};
    }
    if(row.channel!=='web'||!platformTools||!actor)interactionFail('AGENT_INTERACTION_TOOL_DENIED',403);
    return platformTools.execute(actor,name,args);
   }};
  },
  async participants(actor){return repository.participants(actor,agentId);},
  async configureParticipant(actor,input){
   if(!input||Object.keys(input).some(k=>!['channel','actorRef','canInvoke','expectedRevision'].includes(k))||!['qq','web'].includes(input.channel)||typeof input.canInvoke!=='boolean'||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0)interactionFail('AGENT_INTERACTION_INPUT');
   if(input.channel==='qq'?(!/^[1-9][0-9]{4,15}$/u.test(input.actorRef??'')||!Number.isSafeInteger(Number(input.actorRef))):!interactionUuid(input.actorRef))interactionFail('AGENT_INTERACTION_INPUT');
   return repository.configureParticipant(actor,agentId,input);
  },
 };
}
