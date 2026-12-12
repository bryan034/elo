# NGINX gateway

The [base stack](../docker/compose.yaml) binds NGINX to `127.0.0.1:${GATEWAY_PORT:-8080}`.
[nginx.conf](nginx.conf) routes pages to Next.js and the [public API prefixes](../../docs/api/README.md)
to eight FastAPI services. The gateway rejects private `/internal/` routes and unknown API prefixes.
It uses [Docker DNS](https://docs.docker.com/engine/network/#dns-services) and
[dynamic upstream resolution](https://nginx.org/en/docs/http/ngx_http_upstream_module.html#server)
to pick up replacement containers. Reload after changing the mounted configuration.

## Host HTTPS

The [production overlay](../docker/compose.production.yaml) runs [start.sh](start.sh) inside NGINX.
It reads the container's IPv4 default gateway, trusts that single host bridge address for
[real client addresses](https://nginx.org/en/docs/http/ngx_http_realip_module.html) and HTTPS,
and blocks development routes, local accounts and HMR. This assumes a dedicated Linux host
with trusted local processes. Keep the loopback port private.

The [Caddyfile](../caddy/Caddyfile) terminates HTTPS on the host. Supply only `ELO_SITE_URL`,
`CADDY_BIND`, `CADDY_TLS` and `GATEWAY_PORT` to Caddy. Defaults use `https://localhost`,
`127.0.0.1`, the internal issuer and port 8080. Keep Caddy's data directory persistent,
including its local CA. The rehearsal uses a client-specific trust bundle and leaves
the system trust store alone. A public deployment requires an approved hostname,
external bind address and the ACME issuer.

[Caddy replaces incoming forwarding headers](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#defaults)
and strips caller-supplied `Forwarded` and `X-Real-IP`. NGINX passes the verified identity
to Profile and uses the same address for request limits. Development HTTP ignores forwarded
protocols and addresses. A proxy or CDN in front of Caddy would require a new trust review.

The active config forwards `/_next/hmr` and `/_next/webpack-hmr` WebSocket upgrades to Next.js for
the opt-in [Docker development setup](../docker/README.md#hot-reload-during-development).
Reload/restart NGINX after config edits. Production Next.js does not expose an HMR server.

Model-backed Career, CV, skill and quiz routes allow 3600 seconds of upstream inactivity,
so slow model calls are not cut off. Other routes keep their own limits. Restart or reload
the gateway after changing its mounted `nginx.conf`.

Roadmap's "Check yourself" quiz routes (`/api/v1/roadmaps/planner/tasks/check/`) make one synchronous model call each and allow a 32 KiB body. `/api/v1/roadmaps/planner/tasks/ask` (Ask Pip about one task) also makes one synchronous model call and allows a 128 KiB body.

Calendar requests under `/api/v1/roadmaps/calendars` use the same session and forwarding rules, a 64 KiB body limit and a 120-second timeout. For `/calendar-oauth.html`, NGINX omits the query from the request to Next.js. The popup reads the code and state from the browser URL and clears them. Both locations disable access logging.

Jobs requests have a 60-second upstream timeout for bounded live employer-board aggregation. No scheduled catalogue worker is required.

The gateway forwards `/api/v1/socials/` to the pilot service with the same browser session translation, a 16 KiB request body limit, and a 45-second upstream timeout. Expert application code, verification and submission requests are limited to 4 KiB. The private Profile verification routes stay behind the `/internal/` block.

The active gateway also forwards `/api/v1/dashboard` to the stateless dashboard service on the private backend network, with a 60-second upstream timeout. The dashboard validates the owner session and reads Roadmap and Assessment through their APIs.

Profile billing status, Checkout and portal requests use the same browser
session translation and a 4 KiB body limit. The billing bucket allows 60 requests
per minute per IP with a burst of 10. `/api/v1/profile/billing/webhook` accepts
up to 256 KiB and forwards `Stripe-Signature` to Profile. The gateway strips
session cookies and bearer credentials on that route.

## Browser session boundary

Profile sets `elo_session=<public marker>.<server credential>` with HttpOnly,
SameSite=Strict and `/api/v1` scope; production also sets Secure and requires HTTPS.
For `X-Elo-Browser: 1` requests, every API location derives Authorization only from
a correctly shaped cookie whose marker matches `X-Elo-Session`. Supplied browser
Authorization headers are ignored. Cookies alone and mismatched/stale markers do
not authenticate. The custom headers require a CORS preflight from foreign origins;
the gateway/services do not enable cross-origin browser API access. Do not add
permissive credentialed CORS. Explicit bearer clients without the browser header
and private service-to-service calls retain their existing protocol.

Deploy the Profile, frontend and gateway changes together, then reload NGINX.
Existing browser sessions must sign in again. No database migration is needed.

Verify cookie/marker matching, CSRF rejection and bearer compatibility without the
application stack or private configuration:

```sh
python3.12 infrastructure/testing/gateway_browser_session_smoke.py
```

This uses disposable Docker resources with synthetic upstreams and removes them on
exit. It uses the exact gateway image from the base Compose file and `python:3.12-slim`.
With Caddy installed on the Linux host, require the additional HTTPS run to check two
client addresses, spoofed headers, an untrusted container, body limits and private routes.
The configuration checks use the Compose CLI with synthetic settings and no running stack.

```sh
python3.12 infrastructure/testing/gateway_browser_session_smoke.py --https
python3.12 infrastructure/testing/test_production_config.py -v
```

The gateway limits account access to three requests per second per IP. Password recovery allows three requests per minute. Career imports and CV uploads each allow two requests per minute in their own buckets. The gateway allows a short burst in each bucket and returns HTTP 429 when a request exceeds it.
