import {pluginFail} from '../../agent-plugin-contract.mjs';
import {AGENT_BANTER_CONVERSATION_WORKFLOW} from '../../agent-context-conversation.mjs';
import {createBanterModeService} from './service.mjs';
import {BANTER_PLUGIN} from './contracts.mjs';

export const BANTER_PLUGIN_MANIFEST=Object.freeze({schemaVersion:'agent-plugin-v1',...BANTER_PLUGIN,hostApiVersion:1,kind:'presentation',displayName:'轻松斗嘴',defaultEnabled:false,dependencies:[],capabilities:[{key:'provider.text.generate',version:1}],tools:[],backendTools:[],taskKinds:[],workflows:[{key:AGENT_BANTER_CONVERSATION_WORKFLOW.workflowKey,version:AGENT_BANTER_CONVERSATION_WORKFLOW.workflowVersion}],publicCapabilities:['natural-banter'],legacyTaskKinds:[]});
// A trusted presentation adapter, not another Agent, provider or tool gateway.
export const banterAgentPlugin=Object.freeze({manifest:BANTER_PLUGIN_MANIFEST,descriptions:[],workflows:[AGENT_BANTER_CONVERSATION_WORKFLOW],toolContracts:[],responseSchemas:{},admit:async()=>null,executeTask:async()=>pluginFail('AGENT_PLUGIN_TASK_KIND_INVALID'),createPresentation:createBanterModeService});
