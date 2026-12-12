// QA only: a successful authenticated read may touch this existing runtime
// timestamp after five minutes. Every other grant field and row stays exact.
import {stableJson as canonical} from '../../apps/api/src/researcher-qa-protocol/stable-json.mjs';
const fail=()=>{throw Error('PUBLIC_AUTH_ACTIVITY_PROOF_INVALID');};
export function proveAuthActivity({before,after,grantIds,startedAt,completedAt}){
 if(!Array.isArray(before)||!Array.isArray(after)||before.length!==after.length||before.length>2000||!Array.isArray(grantIds)||!grantIds.length||grantIds.length>20||new Set(grantIds).size!==grantIds.length||!Number.isFinite(startedAt)||!Number.isFinite(completedAt)||completedAt<startedAt||completedAt-startedAt>60000)fail();
 const rows=list=>{const map=new Map();for(const row of list){if(!row||typeof row.id!=='string'||map.has(row.id))fail();map.set(row.id,row);}return map;},left=rows(before),right=rows(after);if(grantIds.some(id=>!left.has(id)))fail();let changed=0;
 for(const [id,a]of left){const b=right.get(id);if(!b)fail();if(canonical(a)===canonical(b))continue;
  if(!grantIds.includes(id)||canonical(Object.keys(a).sort())!==canonical(Object.keys(b).sort()))fail();const omit=value=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='last_seen_at'));
  if(canonical(omit(a))!==canonical(omit(b)))fail();const old=Date.parse(a.last_seen_at),next=Date.parse(b.last_seen_at);
  if(!Number.isFinite(old)||!Number.isFinite(next)||next<=old||old>startedAt-300000+1000||next<startedAt-1000||next>completedAt+1000)fail();changed++;
 }
 return {changedGrantRows:changed,changedFields:changed?['last_seen_at']:[],grantInventoryPreserved:true,allAuthorityAndExpiryFieldsPreserved:true,oldRowsDeleted:false};
}
