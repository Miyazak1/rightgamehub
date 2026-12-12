import crypto from 'node:crypto';
import {createBuiltinAgentPluginHost} from './agent-plugin-catalog.mjs';
import {createAgentRuntimeServices} from './agent-runtime-services.mjs';
import {createGitHubRuntimePorts} from './agent-plugins/github/runtime.mjs';
import {loadAgentBlogPrivateCanaryConfig,PostgresAgentBlogPrivateCanaryPreflightRepository} from './agent-blog-private-canary-preflight.mjs';
import {PostgresAgentBlogPrivateCanaryInputRepository,createAgentBlogPrivateCanaryManualRunner} from './agent-blog-private-canary-manual-run.mjs';
import {createAgentRuntimeWorker} from './agent-runtime-worker.mjs';
import {createAgentBlogAutonomousDiscoveryCanary} from './agent-blog-candidate-discovery.mjs';
import {createAgentBlogFoundationShadowHandlers} from './agent-blog-foundation-shadow.mjs';
import {createAgentBlogCandidateDraftHandoffCanary} from './agent-blog-candidate-handoff.mjs';
import {PostgresAgentBlogCanaryAcceptanceRepository,createAgentBlogCanaryAcceptanceService} from './agent-blog-canary-acceptance.mjs';
import {createAgentBlogPrivateCanarySupervisor} from './agent-blog-private-canary-supervisor.mjs';

// Original private draft workflow; all repositories and gateways come from the
// same public kernel. Construction neither connects nor starts background work.
export function createAgentBlogPrivateCanaryRuntime({env=process.env,applicationName,pool:suppliedPool}={}){
 if(!env.DATABASE_URL&&!suppliedPool)throw Error('DATABASE_URL is required');if(!env.AGENT_SECRET_ENCRYPTION_KEY)throw Error('AGENT_SECRET_ENCRYPTION_KEY is required');
 const config=loadAgentBlogPrivateCanaryConfig(env);if(!config.enabled)throw Error('AGENT_BLOG_PRIVATE_CANARY_DISABLED');
 const pluginHost=createBuiltinAgentPluginHost({env}),core=createAgentRuntimeServices({env,pool:suppliedPool,applicationName:applicationName??'gamehub-agent-blog-private-canary',toolConfiguration:pluginHost.toolConfiguration({env}),responseSchemas:pluginHost.responseSchemas()}),{pool,runtimeRepository,artifactRepository,providerGateway,toolGateway}=core,ports=createGitHubRuntimePorts(core);
 const draftHandlers=createAgentBlogFoundationShadowHandlers({toolGateway,providerGateway,artifactRepository,draftGateway:ports.draftGateway,researchEvidenceRepository:ports.researchEvidenceRepository});
 const worker=(requestId,runId,handlers,kind)=>createAgentRuntimeWorker({repository:runtimeRepository,handlers,targetRunId:runId,workerId:`agent-blog-private-canary-${kind}-${requestId}`.slice(0,120),instanceId:crypto.randomUUID(),leaseSeconds:180,heartbeatSeconds:30,pollMilliseconds:1000,recoveryBatch:1,outboxBatch:25,metadata:{role:kind,agentUserId:config.agentUserId}});
 const originalRunner=createAgentBlogPrivateCanaryManualRunner({config,preflightRepository:new PostgresAgentBlogPrivateCanaryPreflightRepository(pool),inputRepository:new PostgresAgentBlogPrivateCanaryInputRepository(pool),discoveryCanary:createAgentBlogAutonomousDiscoveryCanary({runtimeRepository,enabled:true}),handoffCanary:createAgentBlogCandidateDraftHandoffCanary({runtimeRepository,artifactRepository,enabled:true}),createDiscoveryWorker:(runId,requestId)=>worker(requestId,runId,ports.discoveryHandlers,'discovery'),createDraftWorker:(runId,requestId)=>worker(requestId,runId,draftHandlers,'draft')});
 const runner={...originalRunner,run:async(...args)=>{pluginHost.requirePlugin('mooyu.github');return originalRunner.run(...args);}},acceptanceService=createAgentBlogCanaryAcceptanceService({repository:new PostgresAgentBlogCanaryAcceptanceRepository(pool)}),supervisor=createAgentBlogPrivateCanarySupervisor({runner,acceptanceService});
 let closing;return Object.freeze({config,pool,acceptanceService,supervisor,close:()=>closing??=core.close()});
}
