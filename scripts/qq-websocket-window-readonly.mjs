// Current public window entry; shared loader owns source and command boundaries.
export {collectWSWindow} from './agent-public-historical-readonly-window-contracts.mjs';
export {PUBLIC_READONLY_NODE as WS_WINDOW_READONLY_NODE} from './agent-public-readonly-command.mjs';
import {publicReadonlyCommand} from './agent-public-readonly-command.mjs';
export function wsWindowReadonlyCommand(options={}){
 if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>k!=='view')||!['window','outbox'].includes(options.view??'window'))throw Error('EXACT_READONLY_VIEW_REQUIRED');
 return publicReadonlyCommand(options.view??'window');
}
