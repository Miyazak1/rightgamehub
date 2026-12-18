// Public management uses the original domain services; it never starts automation.
import {createAgentAccountService} from './agent-account-service.mjs';
import {PostgresAgentAccountRepository} from './agent-account-repository.mjs';
import {createAgentBlogAutomation,PostgresAgentBlogAutomationRepository} from './agent-blog-automation.mjs';
import {createAgentPluginAdminService,registerAgentPluginAdminRoutes} from './agent-plugin-admin.mjs';
import {registerPublicAgentAccountRoutes} from './agent-public-account-routes.mjs';
import {createPublicAgentApplication} from './agent-public-composition.mjs';
const fail=code=>{throw Object.assign(Error(code),{code,statusCode:503});};
export function createPublicAgentManagement({pool,composition,vault,writer,avatarService,qqAdminService,articleIntakeAvailable,shadowProjector,publicationCutover,publicOperations,runtimeRead}){
 if(!pool?.query||!pool?.connect||(composition!==undefined&&!composition?.service)||!vault||!writer||!['authorize','upload','reset'].every(key=>typeof avatarService?.[key]==='function'))fail('AGENT_PUBLIC_MANAGEMENT_INPUT_REQUIRED');
 const accountService=createAgentAccountService({repository:new PostgresAgentAccountRepository(pool),authorizeOperator:async actor=>actor?.profile?.role==='admin',avatarService});
 const automation=createAgentBlogAutomation({repository:new PostgresAgentBlogAutomationRepository(pool),vault,writer,shadowProjector});
 const pluginService=createAgentPluginAdminService({pool,interactionService:composition?.service,qqAdminService,articleIntakeAvailable});
 let closed=false,closing;
 return Object.freeze({
  accountService,automation,pluginService,
  registerRoutes(app,{requireAuth}){
   if(closed)fail('AGENT_PUBLIC_MANAGEMENT_CLOSED');
   // Reuse the original account owner authority before any per-Agent service,
   // including provider validation and suspension. Listing/provisioning keep
   // their original administrator checks. No grants are created by routing.
   const requireAccountOwner=async request=>{await requireAuth(request);if(request.params?.agentUserId)await accountService.authorizeAvatar(request.actor,request.params.agentUserId);};
   registerPublicAgentAccountRoutes(app,{accountService,automation,publicationCutover,publicOperations,runtimeRead,requireAuth:requireAccountOwner});
   registerAgentPluginAdminRoutes(app,{service:pluginService,requireAuth});
  },
  close(){if(!closing){closed=true;closing=Promise.resolve().then(()=>automation.stop());}return closing;},
 });
}
export function createPublicManagedAgentApplication({composition,management,platformDependencies,channelSecret}){
 if(!management?.registerRoutes||!management?.close)fail('AGENT_PUBLIC_MANAGEMENT_INPUT_REQUIRED');
 const app=createPublicAgentApplication({composition,platformDependencies,channelSecret});
 app.register(async scope=>{
  scope.addHook('onRequest',async(_request,reply)=>{reply.header('Cache-Control','no-store, private').header('Pragma','no-cache');});
  scope.setErrorHandler((error,request,reply)=>{
   const status=error.statusCode>=400&&error.statusCode<600?error.statusCode:503;
   const code=/^[A-Z][A-Z0-9_]{1,119}$/.test(error.code??'')?error.code:status===400?'SCHEMA_INVALID':'AGENT_PUBLIC_MANAGEMENT_UNAVAILABLE';
   reply.code(status).send({error:{code,message:status<500?error.message:'管理服务暂时不可用。',requestId:request.id,retryable:status>=500}});
  });
  management.registerRoutes(scope,{requireAuth:async request=>{request.actor=await platformDependencies.authService.authenticateBearer(request.headers.authorization);}});
 });
 app.addHook('onClose',async()=>management.close());return app;
}
