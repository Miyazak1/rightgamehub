// Local entry-plan adapter. The shared reader stays callback-only; this boundary
// supplies a metadata/SELECT-only default for the existing standalone host CLIs.
import {spawnSync} from 'node:child_process';
import {PublicComposeReviewReader} from './agent-public-compose-review-reader.mjs';
import {assertReadOnlyDocker} from './agent-public-historical-review-safety-contracts.mjs';
export {composeArgs,fingerprint,SCHEDULE_INVARIANT_SQL} from './agent-public-historical-compose-context-contracts.mjs';
export {PAPER_KEYS} from './agent-public-historical-shared-entry-contracts.mjs';
export {WINDOW_QUERIES} from './agent-public-historical-readonly-window-contracts.mjs';
export const ENTRY_REVIEW_SOURCE_FILES=Object.freeze([
 'agent-public-entry-review-reader.mjs','agent-public-compose-review-reader.mjs',
 'agent-public-historical-review-safety-contracts.mjs','agent-public-historical-compose-context-contracts.mjs',
 'agent-public-historical-readonly-window-contracts.mjs','agent-public-historical-outbox-classification.mjs',
 'agent-public-historical-window-proof-contracts.mjs','agent-public-historical-shared-entry-contracts.mjs',
 'agent-production-entry-window.mjs',
]);
function readonlyDocker(args,options={}){
 assertReadOnlyDocker(args);
 const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:16000000,...options});
 if(r.error||r.status!==0)throw Error('DOCKER_OPERATION_FAILED');
 return r.stdout?.trim()??'';
}
export class PublicEntryReviewReader extends PublicComposeReviewReader {
 constructor(record,{run}={}){super(record,{run:run??readonlyDocker});}
}
