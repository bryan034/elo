#!/bin/sh
set -eu

bridge=$(ip -4 route | awk '$1 == "default" && $2 == "via" {print $3; exit}')
if [ -z "$bridge" ]; then
    echo 'Cannot determine the host bridge for Caddy.' >&2
    exit 1
fi

mkdir -p /etc/nginx/elo
printf 'set_real_ip_from %s;\nreal_ip_header X-Forwarded-For;\n' "$bridge" > /etc/nginx/elo/host.conf
printf '"%s:https" https;\n' "$bridge" > /etc/nginx/elo/host.map
cat > /etc/nginx/elo/blocked.locations <<'EOF'
access_log off;
location ~ ^/api/v1/[^/]+/dev(/|$) { return 404; }
location ~ ^/api/v1/profile/auth/local-accounts/?$ { return 404; }
location ~ ^/_next/(webpack-hmr|hmr)(/|$) { return 404; }
EOF
exec nginx -g 'daemon off;'
