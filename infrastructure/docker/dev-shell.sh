dc() {
  local -a compose
  compose=(docker compose --env-file infrastructure/docker/.env
    -f infrastructure/docker/compose.yaml -f infrastructure/docker/compose.dev.yaml)
  case "${1:-}" in
    up|build)
      local portal
      portal=$("${compose[@]}" --profile admin ps --status running -q admin-portal) || return
      if [ -n "$portal" ]; then
        compose+=(--profile admin)
      fi
      ;;
  esac
  "${compose[@]}" "$@"
}
