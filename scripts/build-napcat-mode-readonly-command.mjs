// Prepare a current public diagnostic command; never execute host probes here.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {pathToFileURL} from 'node:url';
import {processProbeCode} from './agent-public-native-observation.mjs';
import {publicReadonlyCommand,PUBLIC_READONLY_NODE} from './agent-public-readonly-command.mjs';
export function buildNativeModeReadonlyCommand(out){
 new vm.Script(processProbeCode);if(typeof out!=='string'||!out||fs.existsSync(out))throw Error('NEW_OUTPUT_REQUIRED');
 const shell=publicReadonlyCommand('native-mode');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'server-qq-gateway-readonly-verification.txt'),shell);fs.writeFileSync(path.join(out,'syntax-check.mjs'),PUBLIC_READONLY_NODE+String.fromCharCode(10));return out;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){if(process.argv.length!==3)throw Error('EXPLICIT_NEW_OUTPUT_REQUIRED');console.log(buildNativeModeReadonlyCommand(process.argv[2]));}
