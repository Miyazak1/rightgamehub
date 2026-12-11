// Pure fixed-source read-only health probe data; no host execution here.
import {createHash} from 'node:crypto';
export const AUTHORIZED_CONTROL_FILE="docs/releases/agent-public-authorized-readonly-controls-20261211.json";
export const AUTHORIZED_CONTROL_SHA256="d7b7e4810215f0143031f1d426e7d4411ee77e1a54c6376eba85746cb826481b";
export function parseAuthorizedReadonlyControls(bytes){
 const text=bytes.toString('utf8').replace(/\r\n?/g,'\n');if(createHash('sha256').update(text).digest('hex')!==AUTHORIZED_CONTROL_SHA256)throw Error('AUTHORIZED_READONLY_CONTROLS_CHANGED');
 const value=JSON.parse(text);if(value.schemaVersion!=='public-authorized-readonly-controls-v1'||value.kind!=='closed-state-health-readonly-probe'||value.source?.lfSha256!=="3edb2a410aaa2cd306b277088ba842881195eaca2556bf66e030eb7e3c9fc732"||typeof value.desktopReadyProbe!=='string'||value.applicationModulesImported!==false||value.servicesRestarted!==false||value.authorityGranted!==false)throw Error('AUTHORIZED_READONLY_CONTROLS_REQUIRED');return value;
}
