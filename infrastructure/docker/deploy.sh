#!/usr/bin/env bash
# Builds and starts the checked-out release on the production server, then removes unused images.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

elo_prod() {
  docker compose --project-name elo-production --env-file infrastructure/docker/.env \
    -f infrastructure/docker/compose.yaml -f infrastructure/docker/compose.production.yaml "$@"
}

elo_prod config --format json | python3 infrastructure/docker/check_production.py
elo_prod --parallel 2 build
elo_prod up -d --wait --wait-timeout 180 mongodb
elo_prod up -d --wait --wait-timeout 180 --no-build --remove-orphans
# Restarting picks up changed gateway config files and new container addresses.
elo_prod restart gateway edge
elo_prod up -d --wait --wait-timeout 180 --no-build
elo_prod exec -T gateway wget -q -O /dev/null http://127.0.0.1/api/v1/profile/auth-config

# Removes every image on this host that no container uses, so the host must be dedicated to elo.
docker image prune --all --force
docker builder prune --force --filter until=168h
