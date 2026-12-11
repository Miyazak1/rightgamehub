// Fixed legacy inventory and read-only busy-ledger guards, not application wiring.
import {createHash} from 'node:crypto';
export const CUTOVER_CONTROL_FILE="docs/releases/agent-public-cutover-readonly-controls-20261210.json";
export const CUTOVER_CONTROL_SHA256="06ab2a3e11c1aa42885d3ad338cef793d3059647c3c2ed02913b0fe594576028";
export function parseCutoverReadonlyControls(bytes){
 const text=bytes.toString('utf8').replace(/\r\n?/g,'\n');if(createHash('sha256').update(text).digest('hex')!==CUTOVER_CONTROL_SHA256)throw Error('CUTOVER_READONLY_CONTROLS_CHANGED');
 const value=JSON.parse(text);if(value.schemaVersion!=='public-cutover-readonly-controls-v1'||value.kind!=='closed-inventory-and-readonly-window-guards'||value.source?.lfSha256!=="1dcbf5e2e9202867fec8f76de9f3f63b43585c87b27f1bcbd784cf8c352606b6"||!Array.isArray(value.windowQueries)||value.windowQueries.length!==15||value.applicationModulesImported!==false||value.workersStarted!==false||value.authorityGranted!==false)throw Error('CUTOVER_READONLY_CONTROLS_REQUIRED');
 return value;
}
