const query=scope=>{if(!scope||!['conversation','operator'].includes(scope.scope)||Object.keys(scope).some(k=>!['scope','interactionId','agentId'].includes(k))||(scope.scope==='conversation'&&!/^[a-f0-9-]{36}$/i.test(scope.interactionId??''))||(scope.scope==='operator'&&scope.interactionId!==undefined))throw new TypeError('Invalid memory scope');return'?'+new URLSearchParams(scope);};
export const agentMemoryApi=request=>({
 getAgentMemoryWorkspace:(scope,options)=>request('/v1/me/agent/memory/workspace'+query(scope),{...options,auth:true}),
 explainAgentMemory:(scope,id,options)=>request('/v1/me/agent/memory/'+encodeURIComponent(id)+query(scope),{...options,auth:true}),
 executeAgentMemoryCommand:(scope,body,options)=>request('/v1/me/agent/memory/commands'+query(scope),{...options,auth:true,method:'POST',body}),
});
