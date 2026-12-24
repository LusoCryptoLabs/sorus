#!/bin/sh
# Rebuilds both scripts, in both forms, in a container (Dockerfile.repro) and compares
# them with the reference binaries in bin/. Needs Docker: sh scripts/repro.sh
set -e
cd "$(dirname "$0")/.."
docker build -t badge-repro -f Dockerfile.repro .
docker run --rm badge-repro
