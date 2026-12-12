// Complete historical authorization wrapper closure; reads/writes stay with caller.
import {CUTOVER_TOOL_FILES} from './agent-public-cutover-bundle.mjs';
import {createPublicToolBundle} from './agent-public-tool-bundle.mjs';
export const AUTHORIZED_SOURCE_FILE='scripts/agent-public-authorized-upgrade.mjs';
export const AUTHORIZED_LAUNCHER_FILE='authorized-agent-upgrade.mjs';
export const AUTHORIZED_TOOL_FILES=Object.freeze([...new Set([...CUTOVER_TOOL_FILES,
 'docs/releases/agent-public-authorized-readonly-controls-20261211.json',
 'docs/releases/agent-public-observation-protected-identities-20261210.json',
 'scripts/agent-public-authorized-upgrade.mjs','scripts/agent-public-authorized-controls.mjs',
 'scripts/agent-public-authorized-bundle.mjs','scripts/agent-public-observation-closed-controls.mjs',
 'scripts/agent-public-operator-sequences.mjs'
])].sort());
export function authorizedToolBundle({read}={}){
 return createPublicToolBundle({files:AUTHORIZED_TOOL_FILES,entry:AUTHORIZED_SOURCE_FILE,alias:'scripts/authorized-agent-upgrade.mjs',launcher:{path:AUTHORIZED_LAUNCHER_FILE,source:"import {main} from './scripts/authorized-agent-upgrade.mjs';\nimport path from 'node:path';import {pathToFileURL} from 'node:url';\nexport * from './scripts/authorized-agent-upgrade.mjs';\nif(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await main();\n"},read});
}
