#!/usr/bin/env bash
set -euo pipefail
umask 077
release_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
spec=${1:?Usage: server-plan-readonly.sh /private/server-spec.json /www/backup/gamehub/agent-unified-review-20261202-NEW}
record=${2:?A new private review directory is required}
test "$#" -eq 2
case "$record" in /www/backup/gamehub/agent-unified-review-20261202-*) ;; *) printf '%s\n' 'NEW_PRIVATE_REVIEW_PATH_REQUIRED'; exit 2;; esac
test ! -e "$record"
test -f "$spec"
runtime=''
for candidate in "$(command -v node || true)" /www/server/nodejs/*/bin/node; do
  if test -x "$candidate" && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0])===22?0:1)' >/dev/null 2>&1; then runtime=$candidate; break; fi
done
test -n "$runtime" || { printf '%s\n' 'EXISTING_NODE22_REQUIRED'; exit 2; }
cd -- "$release_dir"
sha256sum --check SHA256SUMS
# Does not import images or execute generated stop/up/migration/bootstrap commands.
nice -n 10 "$runtime" scripts/agent-shared-entry-release-plan.mjs plan "$release_dir" "$spec" "$record"
