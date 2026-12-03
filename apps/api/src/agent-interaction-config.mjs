import {interactionUuid,interactionFail} from './agent-interaction-contracts.mjs';
export function loadAgentInteractionConfig(env={}){
 if(env.AGENT_INTERACTIONS_ENABLED!=null&&!['true','false'].includes(env.AGENT_INTERACTIONS_ENABLED))interactionFail('AGENT_INTERACTION_ENABLE_FLAG_INVALID',503);
 const enabled=env.AGENT_INTERACTIONS_ENABLED==='true',agentId=env.AGENT_INTERACTIONS_AGENT_USER_ID??env.AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID;
 if(enabled&&(!interactionUuid(agentId)||(env.AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID&&agentId!==env.AGENT_BLOG_PUBLIC_RUNTIME_AGENT_USER_ID)||(env.QQ_ADMIN_ENABLED==='true'&&agentId!==env.QQ_ADMIN_AGENT_USER_ID)))interactionFail('AGENT_INTERACTION_IDENTITY_CONFIG_MISMATCH',503);
 if(enabled)for(const key of ['PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED','PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED'])if(env[key]!=null&&env[key]!=='false')interactionFail('AGENT_INTERACTION_PAPER_MUST_REMAIN_DISABLED',503);
 const mode=env.AGENT_UNIFIED_ARCHITECTURE_MODE??'legacy';
 if(!['legacy','unified','guarded-compat'].includes(mode))interactionFail('AGENT_UNIFIED_MODE_INVALID',503);
 if(env.AGENT_UNIFIED_ARCHITECTURE_ENABLED!==undefined)interactionFail('AGENT_UNIFIED_USE_MODE_CONFIG',503);
 const unified=mode!=='legacy';
 if(unified&&!enabled)interactionFail('AGENT_UNIFIED_INTERACTIONS_REQUIRED',503);
 if(unified&&!env.AGENT_SECRET_ENCRYPTION_KEY)interactionFail('AGENT_UNIFIED_SECRET_REQUIRED',503);
 for(const key of ['AGENT_SHARED_SESSIONS_ENABLED','AGENT_CONVERSATION_SUMMARY_ENABLED'])if(env[key]!==undefined&&!['true','false'].includes(env[key]))interactionFail('AGENT_SESSION_ENABLE_FLAG_INVALID',503);
 const sharedSessions=env.AGENT_SHARED_SESSIONS_ENABLED==='true',summaries=env.AGENT_CONVERSATION_SUMMARY_ENABLED==='true';
 if((sharedSessions||summaries)&&mode!=='unified')interactionFail('AGENT_SESSION_UNIFIED_REQUIRED',503);
 if(env.AGENT_BANTER_ENABLED!==undefined&&!['true','false'].includes(env.AGENT_BANTER_ENABLED))interactionFail('AGENT_MODE_ENABLE_FLAG_INVALID',503);
 const banter=env.AGENT_BANTER_ENABLED==='true';if(banter&&(mode!=='unified'||!sharedSessions||!summaries))interactionFail('AGENT_MODE_COMMON_SERVICES_REQUIRED',503);
 return {enabled,agentId,unified,mode,compatibility:mode==='guarded-compat',sharedSessions,summaries,banter};
}
