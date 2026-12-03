// Registered only by the explicit unified startup switch. All entries share the
// management service and derives its access from authenticated server context.
export function registerAgentMemoryManagementRoutes(app,{service,requireAuth,resolveAccess}={}){
 if(!service?.agentId||typeof requireAuth!=='function'||typeof resolveAccess!=='function')throw Error('AGENT_MEMORY_ROUTES_CONFIG_REQUIRED');
 const run=async(req,reply,fn)=>{reply.header('Cache-Control','no-store');try{return{data:await fn(await resolveAccess(req))};}catch(e){const code=/^AGENT_[A-Z0-9_]+$/.test(e.code??'')?e.code:'AGENT_MEMORY_UNAVAILABLE';reply.status(e.statusCode??503);return{error:{code}};}};
 app.get('/v1/me/agent/memory',{preHandler:requireAuth},(req,reply)=>run(req,reply,access=>service.list(access)));
 app.get('/v1/me/agent/memory/workspace',{preHandler:requireAuth},(req,reply)=>run(req,reply,access=>service.workspace(access)));
 app.get('/v1/me/agent/memory/preferences',{preHandler:requireAuth},(req,reply)=>run(req,reply,access=>service.preferences(access)));
 app.get('/v1/me/agent/memory/:memoryId',{preHandler:requireAuth},(req,reply)=>run(req,reply,access=>service.explain(access,req.params.memoryId)));
 app.post('/v1/me/agent/memory/commands',{preHandler:requireAuth,bodyLimit:12000},(req,reply)=>run(req,reply,access=>service.execute(access,req.body)));
}
