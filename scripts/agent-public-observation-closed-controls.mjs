// Fixed closed-state control data; caller supplies bytes and performs any I/O.
import {createHash} from 'node:crypto';
const fail=code=>{throw Error(code);};
export const OBSERVATION_PROTECTED_IDENTITIES_FILE='docs/releases/agent-public-observation-protected-identities-20261210.json';
export const OBSERVATION_PROTECTED_IDENTITIES_SHA256='fb063029d820925626a33a731ab3fa249c3a7723d6b8c2f6c880aad7eba1316e';
export function parseObservationProtectedIdentities(bytes){
 const text=bytes.toString('utf8').replace(/\r\n?/g,'\n');if(createHash('sha256').update(text).digest('hex')!==OBSERVATION_PROTECTED_IDENTITIES_SHA256)fail('OBSERVATION_PROTECTED_IDENTITIES_CHANGED');
 const value=JSON.parse(text);if(value.schemaVersion!=='public-observation-protected-identities-v1'||value.kind!=='closed-state-read-only-control'||!Array.isArray(value.workers)||value.workers.length!==2)fail('OBSERVATION_PROTECTED_IDENTITIES_REQUIRED');return value;
}
