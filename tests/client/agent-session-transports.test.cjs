const test=require('node:test'),assert=require('node:assert/strict');
for(const [name,file,factory]of[['main','index.mjs','createApiClient'],['assistant/practice','practice.mjs','createPracticeApiClient']]){
 test(name+' transport exposes authenticated session management and projection without retrying mutations',async()=>{
  const module=await import('../../packages/platform-api-client/src/'+file),calls=[],id='11111111-1111-4111-8111-111111111111';
  const api=module[factory]({getAccessToken:()=>name,fetchImpl:async(url,init)=>{calls.push({url,init});return Response.json({data:{accepted:true}});}});
  assert.equal(typeof api.listAgentSessions,'function');assert.equal(typeof api.executeAgentSessionCommand,'function');assert.equal(typeof api.getAgentConversationProjection,'function');
  await api.listAgentSessions(id);await api.getAgentConversationProjection(id);
  const command={schemaVersion:'agent-session-command-v1',requestId:id,operation:'create',expectedRevision:0,title:'transport acceptance'};
  await api.executeAgentSessionCommand(id,command);
  assert.deepEqual(calls.map(x=>x.url),['/v1/me/agent/sessions?interactionId='+id,'/v1/me/agent/conversation-projection?interactionId='+id,'/v1/me/agent/sessions/commands?interactionId='+id]);
  assert(calls.every(x=>x.init.headers.Authorization==='Bearer '+name));assert.equal(calls[2].init.method,'POST');assert.deepEqual(JSON.parse(calls[2].init.body),command);
  assert.throws(()=>api.listAgentSessions('not-a-source'),TypeError);assert.equal(calls.length,3);
  let attempts=0;const failed=module[factory]({getAccessToken:()=>name,fetchImpl:async()=>{attempts++;return Response.json({error:{code:'LOCAL_UNCERTAIN'}},{status:503});}});
  await assert.rejects(failed.executeAgentSessionCommand(id,command));assert.equal(attempts,1);
 });
}
