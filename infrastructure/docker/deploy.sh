#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

prod_compose=(docker compose --project-name elo-production --env-file infrastructure/docker/.env
  -f infrastructure/docker/compose.yaml -f infrastructure/docker/compose.production.yaml)
elo_prod() {
  "${prod_compose[@]}" "$@"
}

portal=$(elo_prod --profile admin ps --status running -q admin-portal)
validation_args=(infrastructure/docker/check_production.py)
if [[ -n "$portal" ]]; then
  prod_compose+=(--profile admin)
  validation_args+=(--allow-missing-umami)
fi

elo_prod config --format json | python3 "${validation_args[@]}"
elo_prod --parallel 2 build
elo_prod up -d --wait --wait-timeout 180 mongodb
elo_prod up -d --wait --wait-timeout 180 --no-build --remove-orphans
elo_prod restart gateway
elo_prod exec -T edge caddy reload --config - --adapter caddyfile < infrastructure/gateway/Caddyfile
elo_prod up -d --wait --wait-timeout 180 --no-build
elo_prod exec -T gateway wget -q -O /dev/null http://127.0.0.1/api/v1/profile/auth-config

docker image prune --all --force
docker builder prune --force --filter until=168h
