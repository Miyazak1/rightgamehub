// Exact historical worker repair contracts; no deployment entrypoint is present.
// Importing performs no I/O. Context creation writes only when explicitly called.
import fs from 'node:fs';import path from 'node:path';
import {objectHash,runtimeComparable} from './qq-independent-release-common.mjs';
export {newMessageAcceptanceSQL} from './agent-public-historical-receipt-queries.mjs';
const WORKER='mooyu-qq-worker-1';
export const OBSERVATION_STAGE='/www/backup/gamehub/qq-observation-release-20261125-r1';
export const OBSERVATION_RECORD='/www/backup/gamehub/qq-observation-operation-20261125-';
export const OLD_WORKER_SOURCES=Object.freeze({'napcat-control.mjs':'2a2a0fc28e6abc77b64278fa37d88d949d8a85f10ea5c5dd66bbdb6679efc49b','control-server.mjs':'9f2965af83672215acc79aa40ff1bced2910bbc8839c73f15b1e2c705e5fc247','control-store.mjs':'453080b190e283172c44d42924533627ee11d09d048644bbe2d07db4a0a43586','plugins/qq/runtime.mjs':'634527f5bd330271e88da93ffa12c17839aba90d9e07c8d312efcfb392048a33'});
const fail=code=>{throw Error(code);};
export function assertWorkerSources(s,expected=OLD_WORKER_SOURCES){if(objectHash(s)!==objectHash(expected))fail('WORKER_SOURCE_BASE_CHANGED');}
export function createWorkerBuildContext(record,source,alias){if(!/^mooyu-qq-observation-base:20261125-[A-Za-z0-9]+$/u.test(alias))fail('NEW_BASE_ALIAS_REQUIRED');const dir=path.join(record,'build-context');fs.mkdirSync(dir,{mode:0o700});fs.copyFileSync(source,path.join(dir,'napcat-control.mjs'));fs.writeFileSync(path.join(dir,'Dockerfile'),'FROM '+alias+'\nCOPY --chown=node:node --chmod=0444 napcat-control.mjs /app/apps/qq-channel/src/napcat-control.mjs\n',{flag:'wx',mode:0o600});return dir;}
export function assertDeploymentBaseline(before,state,result){const role=state?.roles?.find(r=>r.key==='worker');if(state?.releaseId!=='qq-independent-20261124-r1'||role?.name!==WORKER||role?.compose?.project!=='mooyu-qq'||role?.compose?.service!=='worker'||result?.result!=='QQ_INDEPENDENT_DEPLOYED_GUARDIAN_ENABLED_ACCEPTANCE_PENDING'||before.Image!==state.selected?.worker||before.Image!==result.images?.worker||objectHash(runtimeComparable(before))!==role?.runtimeHash)fail('INDEPENDENT_DEPLOYMENT_BASE_REQUIRED');return role;}
export async function observationSequence(a){await a.preflight();await a.record();await a.build();await a.stop();await a.cooldown();await a.backup();await a.start();await a.verify();}
export function observationRollbackCommand(runtime,record){if(!/^\/root\/mooyu-(?:qq-gateway|github-search)-runtime-20261124-[A-Za-z0-9]+\/node$/u.test(runtime)||!new RegExp('^'+OBSERVATION_RECORD+'[A-Za-z0-9]+$').test(record))fail('REVIEWED_ROLLBACK_PATH_REQUIRED');return '#!/usr/bin/env bash\nset -euo pipefail\nexec 9>/var/lock/mooyu-agent-plugin-release.lock\nflock -n 9\nexec 8>/var/lock/mooyu-qq-guardian.lock\nflock -w 20 8\nexport MOOYU_QQ_OBSERVATION_AUTH=20261125-r1\nexec '+"'"+runtime+"' '"+OBSERVATION_STAGE+"/scripts/update-qq-observation.mjs' rollback '"+record+"'\n";}
