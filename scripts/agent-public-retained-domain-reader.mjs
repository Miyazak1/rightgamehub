// Explicit retained-record loading for read-only domain reviews. No default
// filesystem, Docker, environment, deployment or mutation capability.
import path from 'node:path';
import {PublicDomainReviewReader} from './agent-public-domain-review-reader.mjs';
const fail=code=>{throw Error(code);};
export function loadRetainedDomainReader(record,{read,run,env}={}){
 if(typeof read!=='function'||!env||typeof env!=='object'||Array.isArray(env)||Object.values(env).some(v=>typeof v!=='string'))fail('EXPLICIT_RETAINED_RECORD_CAPABILITIES_REQUIRED');
 const reader=new PublicDomainReviewReader(record,{run}),state=read(path.join(reader.record,'state.private.json'));
 if(!state||typeof state!=='object'||Array.isArray(state))fail('RETAINED_DEPLOYMENT_STATE_REQUIRED');
 if(state.executionLocked===true)fail('GENERATION_ONLY_RECORD_EXECUTION_LOCKED');
 const extra=state.composeEnvironment??{};if(typeof extra!=='object'||Array.isArray(extra)||Object.values(extra).some(v=>typeof v!=='string'))fail('RETAINED_COMPOSE_ENVIRONMENT_INVALID');
 reader.state=state;reader.processEnv={...env,...extra};return reader;
}
