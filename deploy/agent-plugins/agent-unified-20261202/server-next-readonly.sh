#!/usr/bin/env bash
# Identity and prerequisites only. No image imports, configuration writes or service actions.
set -euo pipefail

for role in api qq; do
  if test "$role" = api; then container=gamehub-production-api-1; else container=mooyu-qq-worker-1; fi
  docker exec "$container" node -e '
    const role=process.argv[1], key=role==="qq"?"QQ_DATABASE_URL":"DATABASE_URL";
    try {
      const u=new URL(process.env[key]);
      console.log(JSON.stringify({section:"databaseIdentity",role,host:u.hostname,port:u.port||"5432",database:decodeURIComponent(u.pathname.slice(1)),user:decodeURIComponent(u.username)}));
    } catch {
      console.log(JSON.stringify({section:"databaseIdentity",role,code:"DATABASE_IDENTITY_UNAVAILABLE"}));process.exitCode=1;
    }
  ' "$role"
done

docker inspect gamehub-production-postgres-1 mooyu-qq-postgres-1 \
  --format '{{.Name}}{{range $name,$net := .NetworkSettings.Networks}} network={{$name}} aliases={{json $net.Aliases}}{{end}}'

runtime=''
for candidate in "$(command -v node || true)" /www/server/nodejs/*/bin/node; do
  if test -x "$candidate" && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0])===22?0:1)' >/dev/null 2>&1; then runtime=$candidate; break; fi
done
printf 'NODE22_RUNTIME=%s\n' "${runtime:-NOT_FOUND}"

for lock_name in agent-cutover-files-20261122-r1 agent-cutover-files-post-paper-20261122-r1 agent-cutover-files-post-paper-20261123-r2; do
  lock_file=/www/backup/gamehub/$lock_name/state.private.json
  if test -f "$lock_file" && test ! -L "$lock_file"; then sha256sum -- "$lock_file"; else printf 'OLD_LOCK_REVIEW_REQUIRED=%s\n' "$lock_name"; fi
done

for image in \
  sha256:d92db303963848c4be69594b1020cb53ecc8bb299fda54700bcb704180f85875 \
  sha256:6872ac0c4673f212d478adb620bfb16b57b63410caf2e8bdbab4210ba5f7f1f0 \
  sha256:10b62bdf5c762bc1813122f68fb8eb484d70b719c260e443349ddb270107cd11; do
  if docker image inspect "$image" --format '{{.Id}}' >/dev/null 2>&1; then printf 'TARGET_IMAGE_PRESENT=%s\n' "$image"; else printf 'TARGET_IMAGE_NOT_LOADED=%s\n' "$image"; fi
done
printf '%s\n' 'READONLY_PREREQUISITES_COMPLETE servicesRestarted=false configurationWritten=false imagesImported=false tasksRetried=false'
