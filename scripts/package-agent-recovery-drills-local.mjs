import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileHash} from './agent-recovery-drill-common.mjs';
const root=path.resolve(import.meta.dirname,'..'),out=path.resolve(process.argv[2]??''),revision=process.argv[3]??'';
if(!['','--r3','--r4'].includes(revision))throw Error('UNKNOWN_BUNDLE_REVISION');
if(!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('NEW_E_BUILD_OUTPUT_REQUIRED');
const stem='agent-recovery-drills-20261203'+(revision?'-'+revision.slice(2):''),dir=path.join(out,stem);fs.mkdirSync(path.join(dir,'scripts'),{recursive:true});
for(const f of ['agent-recovery-drill-common.mjs','agent-database-restore-drill.mjs','agent-qq-transport-drill.mjs','agent-recovery-terminal-work-policy.mjs','agent-restore-check-normalization.mjs'])fs.copyFileSync(path.join(root,'scripts',f),path.join(dir,'scripts',f));
fs.copyFileSync(path.join(root,'docs/xiaomoyu-recovery-drills-20261203.zh-CN.md'),path.join(dir,'README.zh-CN.md'));
const shell=`#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
sha256sum --check SHA256SUMS
shopt -s nullglob
reports=(/www/backup/gamehub/agent-unified-review-20261202-*/preparation-report.json)
if (( \${#reports[@]} != 1 )); then echo UNIQUE_REVIEW_DIRECTORY_REQUIRED; exit 2; fi
report=\${reports[0]}
runtime=$(awk -F '"' '$2=="nodeRuntime" {print $4; exit}' "$report")
node_hash=$(awk -F '"' '$2=="nodeSha256" {print $4; exit}' "$report")
[[ "$node_hash" =~ ^[a-f0-9]{64}$ ]]
printf '%s  %s\\n' "$node_hash" "$runtime" | sha256sum --check --status -
case "\${1:-plan}" in
 qq-plan)
  nice -n 10 "$runtime" scripts/agent-qq-transport-drill.mjs plan "$report" ;;
 database-plan)
  nice -n 10 "$runtime" scripts/agent-database-restore-drill.mjs plan "$report" ;;
 plan)
  nice -n 10 "$runtime" scripts/agent-qq-transport-drill.mjs plan "$report"
  nice -n 10 "$runtime" scripts/agent-database-restore-drill.mjs plan "$report" ;;
 qq-disconnect-once)
  AGENT_QQ_DRILL_GUARDIAN_MUTEX=held flock -n /var/lock/mooyu-qq-guardian.lock nice -n 10 "$runtime" scripts/agent-qq-transport-drill.mjs disconnect-once "$report" ;;
 qq-verify-new-reply)
  nice -n 10 "$runtime" scripts/agent-qq-transport-drill.mjs verify-new-reply "$report" "\${2:?EXACT_DRILL_RECORD_REQUIRED}" ;;
 database-restore-isolated)
  nice -n 10 "$runtime" scripts/agent-database-restore-drill.mjs restore-isolated "$report" ;;
 database-complete-isolated)
  failures=(/www/backup/gamehub/agent-database-restore-drill-20261203-*/stopped.json)
  if (( \${#failures[@]} != 1 )); then echo UNIQUE_PRIOR_RESTORE_REQUIRED; exit 2; fi
  prior_record=$(dirname -- "\${failures[0]}")
  nice -n 10 "$runtime" scripts/agent-database-restore-drill.mjs complete-existing-api "$report" "$prior_record" ;;
 *) echo UNKNOWN_DRILL_COMMAND; exit 2 ;;
esac
`;
fs.writeFileSync(path.join(dir,'run.sh'),shell.replace(/\r\n/g,'\n'));
const files=['README.zh-CN.md','run.sh',...fs.readdirSync(path.join(dir,'scripts')).map(f=>'scripts/'+f)].sort();
fs.writeFileSync(path.join(dir,'SHA256SUMS'),files.map(f=>fileHash(path.join(dir,f))+'  '+f).join('\n')+'\n');
const archive=path.join(out,stem+'.tar.gz'),r=spawnSync('tar',['-czf',archive,'-C',out,path.basename(dir)],{encoding:'utf8',windowsHide:true});if(r.status!==0)throw Error('BUNDLE_ARCHIVE_FAILED');
const sha256=fileHash(archive);fs.writeFileSync(archive+'.sha256',sha256+'  '+path.basename(archive)+'\n');
console.log(JSON.stringify({result:'RECOVERY_DRILL_COMPANION_BUNDLE_READY',archive,sha256,bytes:fs.statSync(archive).size,sealedReleaseModified:false,onlineExecuted:false}));
