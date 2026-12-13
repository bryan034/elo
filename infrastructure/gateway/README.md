# NGINX gateway

The profile slice now has an active four-container setup in `infrastructure/docker/compose.yaml`, with `infrastructure/gateway/nginx.conf` and `infrastructure/mongodb/init-profile.js`. See the [application setup guide](../../docs/setup.md). The remaining notes below describe the original scaffold templates.


The gateway is a separate planned container. It routes public page requests to the Next.js frontend and `/api/v1` requests to the appropriate FastAPI service.

`nginx.conf.example` contains a commented route plan only. It is not an active NGINX configuration and does not implement authentication, rate limiting, HTTPS, or routing yet.

When implementing, mount/copy the completed configuration into `/etc/nginx/nginx.conf` inside the gateway image. Preserve the agreed public API paths or explicitly coordinate any prefix rewriting with backend routes. Forward browser authentication context and necessary proxy headers; never blindly trust caller-supplied identity headers.

Only the gateway needs a public application port in the proposed deployment. Next.js and backend containers are reached by Docker service name over private networks. Auth/session callback routes must be routed according to the chosen identity integration.

The active config forwards `/_next/hmr` and `/_next/webpack-hmr` WebSocket upgrades to Next.js for
the opt-in [Docker development setup](../docker/README.md#hot-reload-during-development).
Reload/restart NGINX after config edits. Production Next.js does not expose an HMR server.

Model-backed Career, CV, skill and quiz routes allow 3600 seconds of upstream inactivity,
so slow model calls are not cut off. Other routes keep their own limits. Restart or reload
the gateway after changing its mounted `nginx.conf`.

Roadmap's "Check yourself" quiz routes (`/api/v1/roadmaps/planner/tasks/check/`) make one synchronous model call each and allow a 32 KiB body. `/api/v1/roadmaps/planner/tasks/ask` (Ask Pip about one task) also makes one synchronous model call and allows a 128 KiB body.

Jobs requests have a 60-second upstream timeout for bounded live employer-board aggregation. No scheduled catalogue worker is required.

The gateway forwards `/api/v1/socials/` to the pilot service with the same browser session translation, a 16 KiB request body limit, and a 45-second upstream timeout. Private conversations use the 16 KiB limit with buffering and access logging disabled. Bookmark and connection requests are limited to 2 KiB. Expert application code, verification, submission, listing changes and availability requests are limited to 4 KiB. The private Profile verification routes stay behind the `/internal/` block.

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
exit. It needs Docker plus the `nginx:alpine` and `python:3.12-slim` images.

The gateway limits account access to three requests per second per IP. Password recovery allows three requests per minute. Career imports and CV uploads each allow two requests per minute in their own buckets. The gateway allows a short burst in each bucket and returns HTTP 429 when a request exceeds it.
