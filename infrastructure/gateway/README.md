# NGINX gateway

NGINX routes pages to Next.js and public API paths to the owning services. It translates browser cookies and tab markers into API credentials and blocks private routes. Development publishes NGINX on loopback.

The [production override](../../docs/production.md) publishes only Caddy. Its dedicated ingress network connects to NGINX. Caddy terminates HTTPS, redirects `www.<ELO_DOMAIN>` permanently to `https://<ELO_DOMAIN>`, sets host-only HSTS for one day, returns private, non-cacheable API responses, blocks development routes and replaces incoming forwarding headers. NGINX trusts only the edge container for the client address used by per-IP limits. Restart the gateway after replacing the edge or application containers to refresh resolved addresses.

The active config forwards `/_next/hmr` and `/_next/webpack-hmr` WebSocket upgrades to Next.js for
the opt-in [Docker development setup](../docker/README.md#hot-reload-during-development).
Reload/restart NGINX after config edits. Production Next.js does not expose an HMR server.

Model-backed Career, CV, skill and quiz routes allow 3600 seconds of upstream inactivity,
so slow model calls are not cut off. Other routes keep their own limits. Restart or reload
the gateway after changing its mounted `nginx.conf`.

`/api/v1/career/pip/records` allows a 1 MiB request body for up to 20 Unicode messages
of 4,000 characters each. Access logging and proxy buffering are disabled for this route.

Roadmap's "Check yourself" quiz routes (`/api/v1/roadmaps/planner/tasks/check/`) make one synchronous model call each and allow a 32 KiB body. `/api/v1/roadmaps/planner/tasks/ask` (Ask Pip about one task) also makes one synchronous model call and allows a 128 KiB body.

Jobs requests have a 60-second upstream timeout for bounded live employer-board aggregation. No scheduled catalogue worker is required.

The development application pilot under `/api/v1/jobs/pilot/` accepts up to 64 KiB of JSON. Access logging, buffering and upstream retries are disabled for these requests. Jobs obtains original documents directly from the owner-authenticated CV API. The service registers these routes only with both [development settings](../../services/jobs-service/APPLICATIONS.md#try-the-local-receiver).

The gateway forwards `/api/v1/socials/` to the pilot service with the same browser session translation, a 16 KiB request body limit, and a 45-second upstream timeout. Member profile requests at `/api/v1/socials/profile` allow 768 KiB for a JPEG data URL and experience entries. Private conversations use the 16 KiB limit with buffering and access logging disabled. Bookmark and connection requests are limited to 2 KiB. Expert application code, verification, submission, listing changes and availability requests are limited to 4 KiB. The private Profile verification routes stay behind the `/internal/` block.

Discovery and bookmark requests under `/api/v1/socials/events/external` allow 2 KiB with a 15-second read timeout. Community event requests under `/api/v1/socials/events/community` allow 64 KiB, including edits and draft removal. Both disable access logging and response buffering. Socials returns 404 unless the corresponding development switch is enabled.

The gateway forwards `/api/v1/notifications` to the notification service with the same browser session translation, a 2 KiB request body limit (the public routes take no body), access logging off and a 30-second upstream timeout. Service notification writes at `/internal/v1/notifications` stay behind the `/internal/` block.

The active gateway also forwards `/api/v1/dashboard` to the stateless dashboard service on the private backend network, with a 60-second upstream timeout. The dashboard validates the owner session and reads Roadmap and Assessment through their APIs.

Profile billing status, Checkout and portal requests use the same browser
session translation and a 4 KiB body limit. The billing bucket allows 60 requests
per minute per IP with a burst of 10. `/api/v1/profile/billing/webhook` accepts
up to 256 KiB and forwards `Stripe-Signature` to Profile. The gateway strips
session cookies and bearer credentials on that route.

Analytics uses two exact routes: `GET /analytics/script.js` and `POST /analytics/api/send` (64 KiB body limit), forwarded to Umami with the client address and without cookies or bearer credentials. Access logging is off. Other `/analytics/` paths return 404. NGINX resolves `umami` per request, so the gateway starts without it and these two routes return 502.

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
exit. It verifies the Caddy response headers and development route restrictions over an isolated HTTP listener. It needs Docker plus the `caddy:2-alpine`, `nginx:alpine` and `python:3.12-slim` images.

`/api/v1/profile/account` (account deletion) waits up to 120 seconds for every service.
`/api/v1/profile/account-feedback` accepts 16 KiB without a session and shares the account access limit.

`/api/v1/profile/product-feedback` accepts at most 24 KiB from the browser
session path. The exact URL requires a tab marker and matching session cookie.
The gateway denies alternate spellings before the general Profile prefix,
disables access logging for this route and returns `no-store`. Each IP gets
six requests per minute with a burst of four and HTTP 429 beyond it.
Profile enforces the [synthetic demo gates](../../services/profile-service/FEEDBACK.md).
No operator routes go through this gateway.

The gateway limits account access to three requests per second per IP. Password recovery allows three requests per minute. Career imports and CV uploads each allow two requests per minute in their own buckets. The gateway allows a short burst in each bucket and returns HTTP 429 when a request exceeds it.

The [optional workspace admin portal](../../docs/production.md#workspace-entry-at-elocareerscomadmin) accepts a matched browser session at `POST /api/v1/admin/access` (1 KiB). On `elocareers.com` and [development loopback hosts](../docker/README.md#local-admin-testing) the gateway strips `/admin` from portal paths (4 KiB) and clears upstream Authorization. The portal validates the signed entry cookie and live membership before serving any page, asset or operation. The private service routes stay blocked.
