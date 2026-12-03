const scope=id=>{if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id??''))throw new TypeError('Invalid conversation anchor');return'?interactionId='+encodeURIComponent(id);};
export const agentSessionsApi=request=>({
 listAgentSessions:(id,options)=>request('/v1/me/agent/sessions'+scope(id),{...options,auth:true}),
 executeAgentSessionCommand:(id,body,options)=>request('/v1/me/agent/sessions/commands'+scope(id),{...options,auth:true,method:'POST',body,idempotent:false}),
 getAgentConversationProjection:(id,options)=>request('/v1/me/agent/conversation-projection'+scope(id),{...options,auth:true})
});
