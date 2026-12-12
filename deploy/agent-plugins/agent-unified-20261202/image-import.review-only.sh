#!/usr/bin/env bash
# Explicitly a write to the host image store. Not part of read-only plan.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
test "$#" -eq 0
sha256sum --check SHA256SUMS
docker image load --input images.tar
# No service commands, no pulling, no login or data-volume changes.
