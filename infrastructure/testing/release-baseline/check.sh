#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$HOME/baseline"
pin=473f7bd974dbddca565bf0ffa4dc75c095f60ed7
project=elo-baseline-473f7bd9
case "$1" in Check|Python|All) ;; *) exit 2 ;; esac
exec 9>"$HOME/.baseline.lock"
flock -n 9 || { echo 'A baseline check is already running.' >&2; exit 1; }

verify_source() {
  test "$(git rev-parse HEAD)" = "$pin" &&
  test -z "$(git status --porcelain)"
}
verify_source || { echo 'The disposable checkout differs from the pinned release.' >&2; exit 1; }
echo "Release $pin"
uname -rm
head -1 /etc/os-release
printf 'Guest CPUs %s, visible RAM %s MiB\n' "$(nproc)" "$(free -m | awk '/^Mem:/{print $2}')"
docker version --format 'Docker {{.Server.Version}}'
docker compose version
node -v
npm -v
python3.12 -V
export TIKTOKEN_CACHE_DIR="$HOME/tokenizer" NEXT_TELEMETRY_DISABLED=1 npm_config_offline=true
"$HOME/venvs/career/bin/python" -c "import tiktoken; tiktoken.get_encoding('o200k_harmony')"
echo 'Career tokenizer loaded offline.'

python3.12 - "$project" <<'PY'
import json, os, secrets, socket, subprocess, sys
project = sys.argv[1]
env = dict(HOME=os.environ["HOME"], PATH=os.environ["PATH"], APP_ENV="development",
           AUTH_MODE="local_test", AI_ENABLED="false", OPPORTUNITY_ENABLED="false")
for service in ("PROFILE", "CAREER", "CV", "ASSESSMENT", "ROADMAP", "JOBS", "SOCIALS"):
    env[service + "_DB_PASSWORD"] = secrets.token_hex(24)
env["MONGO_ROOT_PASSWORD"] = secrets.token_hex(24)
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    env["GATEWAY_PORT"] = str(sock.getsockname()[1])
    model = json.loads(subprocess.check_output([
        "docker", "compose", "--env-file", "/dev/null", "-p", project, "-f",
        "infrastructure/docker/compose.yaml", "config", "--format", "json"
    ], env=env))
assert model["name"] == project
assert model["networks"]["database"]["internal"]
for group in ("volumes", "networks"):
    assert model[group] and all(r["name"].startswith(project + "_") and not r.get("external")
                                for r in model[group].values())
ports = [(name, p["host_ip"], str(p["published"]), p["target"])
         for name, service in model["services"].items() for p in service.get("ports", [])]
assert ports == [("gateway", "127.0.0.1", env["GATEWAY_PORT"], 80)]
print("Compose model verified for", project, "with private volumes and one loopback port.")
PY

tmp=$(mktemp -d)
trap 'rm -f -- "$tmp/output"; rmdir "$tmp"' EXIT
check() {
  local label=$1
  shift
  if "$@" > "$tmp/output" 2>&1; then
    echo "PASS $label"
  else
    echo "FAIL $label" >&2
    tail -25 "$tmp/output" >&2
    return 1
  fi
}

if [[ $1 != Python ]]; then
  check 'npm ci (offline cache)' npm ci
  check 'frontend typecheck' npm run typecheck --workspace apps/frontend
  check 'frontend tests' npm run test --workspace apps/frontend
  sed -r 's/\x1B\[[0-9;]*[mK]//g' "$tmp/output" | grep -E '^ *(Test Files|Tests) +[0-9]'
  check 'gateway smoke' python3.12 infrastructure/testing/gateway_browser_session_smoke.py
  tail -1 "$tmp/output"
fi

if [[ $1 != Check ]]; then
  for svc in profile career cv assessment roadmap jobs socials dashboard review; do
    args=(-q)
    if [[ $svc == cv ]]; then args+=(-n 2); fi
    rc=0
    (cd "services/$svc-service" && "$HOME/venvs/$svc/bin/python" -m pytest "${args[@]}") > "$tmp/output" 2>&1 || rc=$?
    if [[ $rc == 5 && $svc == review ]]; then
      echo 'Review has no collected tests (allowed by CI).'
    elif [[ $rc != 0 ]]; then
      echo "FAIL $svc" >&2
      tail -25 "$tmp/output" >&2
      exit "$rc"
    else
      echo "$svc $(tail -1 "$tmp/output")"
    fi
  done
  check 'elo-shared tests' "$HOME/venvs/assessment/bin/python" -m pytest -q packages/elo-shared/tests
  tail -1 "$tmp/output"
fi
verify_source
echo 'Pinned checkout remains clean.'
