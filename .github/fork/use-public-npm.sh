#!/usr/bin/env bash
# Fork builds have no Repox token: point bun.lock and bunfig.toml at the public npm registry (same integrity hashes).
set -euo pipefail
cd "$(dirname "$0")/../.."
sed -i.bak -E 's#https://repox.jfrog.io/artifactory/api/npm/npm/#https://registry.npmjs.org/#g; s#/-/@[^/"]+/#/-/#g' bun.lock
sed -i.bak -E 's#https://repox.jfrog.io/artifactory/api/npm/npm/#https://registry.npmjs.org/#; s#, token = "\$ARTIFACTORY_PRIVATE_READER_PASSWORD"##' bunfig.toml
rm -f bun.lock.bak bunfig.toml.bak
