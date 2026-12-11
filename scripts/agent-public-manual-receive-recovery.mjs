// Pure manual-recovery reservation and ordering contracts. Importing this
// module never reads a host record, operates Docker or changes a QQ session.
// The caller must separately authorize and bind every supplied I/O action.
import {decideQQRecovery} from '../apps/qq-channel/src/recovery-policy.mjs';
const fail=code=>{throw Error(code);};
export function reserveManualReceiveRecovery(prior,now=Date.now()){
 decideQQRecovery(prior,{runtime:{}},now); // Validate the existing state; do not use/reset its derived result.
 if(!prior||prior.manualRequired||prior.lastAt>now)fail('GUARDIAN_REVIEW_PENDING');
 if(prior.incidentHandled)fail('GUARDIAN_INCIDENT_ALREADY_HANDLED');
 const recent=prior.attempts.filter(t=>now-t<86400000);
 if(recent.length>=2)fail('DAILY_RESTART_LIMIT');
 if(recent.length&&now-Math.max(...recent)<900000)fail('RESTART_COOLDOWN');
 return {...structuredClone(prior),attempts:[...prior.attempts,now],lastAt:now,manualRequired:true,incidentHandled:true,lastOutcome:'manual-reception-reserved'};
}
export async function manualReceiveRecoverySequence({reserved,io}){
 let stopIssued=false,started=false;await io.guard();await io.save(reserved);
 try{
  await io.backup(false);await io.guard();await io.confirmIncident();await io.assertIdle();
  reserved.lastOutcome='stop-requested';await io.save(reserved);stopIssued=true;await io.stop();
  try{await io.backup(true);}finally{
   await io.guardStopped();reserved.lastOutcome='start-requested';await io.save(reserved);await io.start();started=true;
  }
  await io.verify();const done={...reserved,manualRequired:false,lastOutcome:'gateway-started'};await io.save(done);return done;
 }catch(e){await io.save({...reserved,lastOutcome:stopIssued&&!started?'gateway-start-required':'review-required'});throw e;}
}
