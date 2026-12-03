import {interactionUuid} from './agent-interaction-contracts.mjs';
import {memoryFail} from './agent-memory-readonly-contracts.mjs';
export function registerSharedSessionRoutes(app,{sessions,projections,repository,requireAuth}){
 async function access(req){
  if(Object.keys(req.query??{}).some(k=>k!=='interactionId')||!interactionUuid(req.query?.interactionId))memoryFail('AGENT_SESSION_ACCESS_INVALID');
  const row=await repository.get(req.query.interactionId);
  if(!row||row.kind!=='message'||row.agent_user_id!==projections.agentId||row.channel!=='web'||row.actor_ref!==req.actor?.userId)memoryFail('AGENT_SESSION_NOT_FOUND',404);
  return{origin:row.origin_json,interactionId:row.id};
 }
 const run=async(req,reply,fn)=>{reply.header('Cache-Control','no-store');try{return{data:await fn(await access(req))};}catch(e){reply.status(e.statusCode??503);return{error:{code:/^AGENT_/.test(e.code??'')?e.code:'AGENT_SESSION_UNAVAILABLE'}};}};
 if(sessions){app.get('/v1/me/agent/sessions',{preHandler:requireAuth},(req,reply)=>run(req,reply,a=>sessions.list(a)));
 app.post('/v1/me/agent/sessions/commands',{preHandler:requireAuth,bodyLimit:6000},(req,reply)=>run(req,reply,a=>sessions.execute(a,req.body)));}
 app.get('/v1/me/agent/conversation-projection',{preHandler:requireAuth},(req,reply)=>run(req,reply,a=>projections.project(a)));
}
