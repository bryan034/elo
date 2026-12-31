# Docker deployment structure

For [synthetic feedback review](../../services/profile-service/FEEDBACK.md),
use the standalone launcher. It selects `compose.feedback-demo.yaml` with a
checkout-specific project, private volumes and explicit synthetic inputs.
The reviewer has separate credentials and two internal networks for its
loopback listener and MongoDB. Keep it separate from the regular stacks below.

For the dedicated server, follow [first production deployment](../../docs/production.md). The production override uses a separate project and a new MongoDB volume. The development helper stays local. The [private admin portal](../../docs/production.md#private-admin-portal) is an optional production profile with workspace entry at `/admin/` only.

The active Compose stack contains the Next.js frontend, NGINX, Profile, saved CV ingestion/review, canonical Career goal/research, Assessment comparisons, Roadmap adviser chat/plans, live Jobs search, Socials, Notification, the stateless Dashboard API and scoped MongoDB users. Review remains a scaffold. Profile sends account email through the configured SMTP provider. See [application setup](../../docs/setup.md).

## Local admin testing

In the private development settings, set `ADMIN_OWNER_EMAIL` to the email of your local elo account. Generate separate local values for `ADMIN_INTERNAL_TOKEN` and `PORTAL_DB_PASSWORD` with `openssl rand -hex 32` twice. Keep the database password stable. Configure SMTP for a test inbox. For cross-service records, also set a distinct `ADMIN_RECORDS_TOKEN`.

From the repository root, start the optional profile and send the initial owner invitation once per local owner.

```sh
source infrastructure/docker/dev-shell.sh
dc --profile admin up -d --build
dc --profile admin exec admin-portal python -m admin_portal.access
```

For [Umami reporting](../../docs/setup.md#admin-reporting), configure a website ID and a read-only reporting key or login. After pulling changes, reload the helper and run `dc --profile admin up -d --build` to update both the portal and Profile. The helper includes a running portal in ordinary `dc up -d --build` and `dc build` commands. Use the explicit profile to start a stopped portal. Existing members do not need another invitation.

Sign in at `http://127.0.0.1:8080` (use your configured gateway port), complete onboarding and refresh the workspace. Open **More → Admin**, within 30 minutes of the invitation. Create an admin password using the elo signup rules, scan the QR code or enter the setup key, and verify the authenticator code. Use **Forgot password?** with the test inbox and linked authenticator to check recovery. Test **Lost or changing authenticator?** with the current admin password and emailed code, then link a new authenticator. Use **Team access** to view local admins and invite testers. Memberships persist in the development MongoDB volume. Use the same loopback hostname throughout sign-in and testing.

## Storage and service boundaries

- `web` connects the gateway and frontend; `backend` carries API dependencies and permitted outbound provider traffic; the isolated `database` network keeps MongoDB private.
- Profile owns account/manual-declaration data. CV owns `elo_ingestion`, its worker and the private `cv_originals` collection. Career owns `elo_career` and its public research/checkpoint metadata.
- CV upload routes use a 3 MiB multipart gateway allowance, disabled buffering and upload rate limit. Provider credentials are server-side. CV parsing dependencies and a private writable directory for locks are required.
- Career uses a non-root read-only container and bounded private tmpfs for temporary previews. Its database-user initialization also provisions missing CV users on existing volumes without resetting credentials or deleting data.
- The `profile_data` volume mounted at `/data/db` persists both structured records and private CV originals. Do not delete it when applying code, routing, credentials or index-compatibility changes.

## Configuration

The public [`.env.example`](.env.example) lists deployment inputs. Keep private values in the single ignored `infrastructure/docker/.env`; preserve existing database passwords and never commit real keys. The template configures Career, CV, Assessment and Roadmap for OpenRouter with one `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`. Career public research uses OpenAI's native web search directly. See [model and search setup](../../docs/setup.md#career-model-and-search-configuration), including migration for existing private files. With `AI_ENABLED=true`, Career requires a model key to start; set it to false until the key is configured if starting without inference.

The shared OpenRouter credential is injected only into the four services that use it. Each service uses its own non-empty `*_LLM_API_KEY` first; the shared key is used only for HTTPS `openrouter.ai` on the default port or port 443. Future model-backed services should explicitly inject `OPENROUTER_API_KEY` only when needed, use `resolve_model_api_key(base_url, service_key)` from `packages/elo-shared/elo_shared/model_sdk.py` before creating the model client, and test that credentials cannot be sent to other endpoints. Do not inject it into the frontend, unrelated services or images. Configuration is not automatically inherited by new features.

Use `CAREER_LLM_API_KEY` for a Career-specific model credential. Public research calls
OpenAI directly with `CAREER_RESEARCH_API_KEY`, or the Career-specific key when Career
inference also uses `https://api.openai.com/v1`.
CV extraction/repair defaults to schema-constrained decoding with `CV_LLM_RESPONSE_MODE=json_schema`. Rebuild the CV image to install its LangGraph runtime, then retry saved uploads. Only providers that support schema output should use this mode; providers without it require explicitly setting `CV_LLM_RESPONSE_MODE=json_object` yourself, which opts out of constrained decoding. The runtime allows one validated repair within the existing worker lease and shared model budgets.

CV may use the shared OpenRouter key or its own `CV_LLM_API_KEY` override; no service-specific `.env` file is needed for Compose. Fixed internal API URLs/database wiring and the CV volume path remain
in Compose. Code-level constants and scaffold services do not gain unused variables.

After applying private setting changes, recreate the affected containers with
`up -d --force-recreate` using both development Compose files. `restart` alone does
not apply changed environment values. Rebuild only when the application image also
needs updated source/dependencies or build-time values (such as the production frontend
Google client ID); hot-reload mounts pick up these Python readers.

After recreating backend containers, restart the gateway once every upstream service
is running. NGINX resolves the configured service names on startup/reload; an unchanged
gateway can keep old container addresses and return 502 for Profile account access.
If a service has exited, fix its startup error first: a missing upstream DNS record
can prevent the gateway from reloading.

The implemented services communicate through authenticated APIs. CV receives `CAREER_SERVICE_URL`; Profile receives `CV_SERVICE_URL` for explicit source attachment; Career receives its CV API URL. No service reads another service's database. Tests use `compose.test.yaml` and deterministic synthetic model responses, with explicit synthetic settings and `--env-file /dev/null` in isolated projects.

For existing installations, read the [rename and data migration notes](../../docs/setup.md#renamed-installations) before rebuilding with the new `elo-profile` project and `elo_*` database defaults. Old volumes are not migrated automatically.

## Analytics

`umami` serves the dashboard on `127.0.0.1:${UMAMI_DASHBOARD_PORT:-3001}` and receives events through the gateway. It joins `backend` and `database`. `umami-db` (PostgreSQL, `umami_data` volume) and the daily `umami-retention` purge in [`infrastructure/umami`](../umami/) join `database` only. The test overrides disable all three with the `umami` profile; Compose still needs `UMAMI_DB_PASSWORD` and `UMAMI_APP_SECRET` to render them. See [analytics setup](../../docs/setup.md#analytics-umami).

## Hot reload during development

For shorter commands, load the repository's shell helper from the repository root
in each terminal session (Bash or Zsh):

```sh
source infrastructure/docker/dev-shell.sh
dc up --build -d
dc restart gateway
```

The `dc` function forwards arguments to Docker Compose with the private configuration
path and both Compose files selected. Run it from the repository root. Sourcing the
helper only defines the function; it does not read configuration or start containers.

From the repository root, run this yourself with your existing private configuration:

```sh
docker compose --env-file infrastructure/docker/.env \
  -f infrastructure/docker/compose.yaml \
  -f infrastructure/docker/compose.dev.yaml up --build -d
docker compose --env-file infrastructure/docker/.env \
  -f infrastructure/docker/compose.yaml \
  -f infrastructure/docker/compose.dev.yaml restart gateway
```

Open `http://localhost:8080`. Build once when switching to this mode. Afterward,
Next.js Fast Refresh updates UI changes and Uvicorn reloads Python changes in
all development APIs except Dashboard. NGINX forwards the HMR WebSocket. Webpack polling is enabled
for Docker Desktop bind mounts. Some React edits trigger a full refresh and reset
unsaved browser state; Python reloads interrupt in-flight requests.

The development image gives the `node` user ownership of the frontend directory
so Next.js can generate `next-env.d.ts` on first startup. If an older image reports
`EACCES` for that file, rebuild the frontend image and recreate its container.

The development image gives the `node` user ownership of the frontend directory so
Next.js can create its generated `next-env.d.ts` on startup. If an older image fails
with `EACCES` for that file, rebuild/recreate `frontend` using both Compose files,
then restart `gateway`. Set `GATEWAY_PORT` in your private configuration to use a
different host port (for example, `8081` means `http://localhost:8081`).

Only source/public/config paths are mounted, read-only. Dependencies stay in the
image; `.next` uses a separate development cache volume. No environment files are
mounted, and agents must not read them or run commands that load private values.
MongoDB retains its existing data volume; do not use `down -v` to switch modes.

Use `dc up -d` to start the stack with existing images. Rebuild only the affected
images after dependency, Dockerfile, or shared Python package changes. For example,
run `dc up -d --build career-service` after changing Career's dependencies.
For a single service with its dependencies already running, use
`dc up -d --no-deps --build career-service` to leave the other containers alone.

All nine Python images share a BuildKit layer for the dependencies declared by
`elo-shared`. Each service then resolves its full requirements against that layer.
The build tools come from the shared package's `build-system.requires`. Keep the
service build requirements in sync so packaging can run offline after source
changes. Career also reuses its Chromium and tokenizer layers across source edits.
The frontend keeps npm downloads and the Next.js build cache in separate
BuildKit mounts. Rebuilds on the same builder can reuse compiler work. The
Next.js cache stays out of the runtime image and allows one writer at a time.
The production dependency layer is pruned once per dependency change, so
source edits reuse it. Generated host TypeScript files do not invalidate the
source layer.
A fresh builder still needs network access to populate these caches.

On a memory-constrained host, finish an image build before starting a separate
VM rehearsal or a second full-stack check. When agents share a Docker daemon,
assign the combined stack run to one worktree and run focused tests in the
others. Measure guest memory separately from host memory and swap.

Recreate containers after changing runtime settings. Restart the affected API
for JSON or data snapshot changes. Uvicorn's default watcher tracks Python files.
Restart the gateway after NGINX changes. Continue using both `-f` options for
development commands. Omit `compose.dev.yaml` and rebuild to return to the
production-style configuration.

## Career URL preview browser

Career installs the pinned Playwright package and Chromium headless shell in its
image. Rebuild/recreate Career after this dependency change, even with hot reload:

```sh
docker compose --env-file infrastructure/docker/.env \
  -f infrastructure/docker/compose.yaml \
  -f infrastructure/docker/compose.dev.yaml up --build -d career-service
docker compose --env-file infrastructure/docker/.env \
  -f infrastructure/docker/compose.yaml \
  -f infrastructure/docker/compose.dev.yaml restart gateway
```

No new API keys are required for supported public Greenhouse/Lever GET endpoints.
The browser runs as the existing non-root service user with its Chromium sandbox
on. Career retains its read-only filesystem, 768 MiB memory cap, dropped capabilities
and no-new-privileges; its private tmpfs is 128 MiB and PID/thread limit is 256.
One browser render may run at a time; a container init reaps terminated descendants. Hosts must support unprivileged user namespaces;
if startup is unavailable, URL imports offer paste/upload rather than disabling the
sandbox. Direct Python runs need `playwright install chromium --only-shell` and
`PLAYWRIGHT_BROWSERS_PATH` pointing to that installation.

[career-browser-seccomp.json](career-browser-seccomp.json) is based on Microsoft's
[Playwright v1.64.1 profile](https://github.com/microsoft/playwright/blob/v1.64.1/utils/docker/seccomp_profile.json)
([Apache-2.0 license](career-browser-seccomp.LICENSE)), with `chroot` allowed for Chromium's namespace-local sandbox while
container capabilities remain dropped. It is applied only to Career. See
[Playwright's Docker guidance](https://playwright.dev/python/docs/docker).
Browser profiles are temporary, receive no service secrets and are removed on exit.
This improves JavaScript-page support; it does not guarantee access to blocked sites.

## Jobs service

`jobs-service` fetches public boards on request. Its `elo_jobs` database holds private application snapshots, erasure records and development pilot attempts. `compose.test.yaml` disables provider access through the existing synthetic-test flag. Apply the [required setting](../../docs/setup.md#jobs-service) before rebuilding.

`socials-service` stores member profiles and photos, expert listings, bookmarks, connections, direct messages, appointments and reports in `elo_socials`. Set the [Socials environment values](../../docs/setup.md#network) before rebuilding an existing Compose checkout.

`notification-service` stores in-app notifications in `elo_notification`. Set the [Notification environment values](../../docs/setup.md#notifications) before rebuilding an existing Compose checkout.

## Assessment and Roadmap adviser services

The active stack now includes separately scoped Assessment and Roadmap services/databases. Apply the [new required settings](../../docs/setup.md#assessment-and-roadmap-adviser) yourself before rebuilding. Their gateway routes stay on `/api/v1`; no additional service host ports are opened. `init-planning.js` creates missing scoped users without resetting existing credentials. Profile/CV/Career images now build from repository root to install the shared skill registry package. Runtime app source mounts remain `/service/app`; shared-package changes require rebuilding the images. No environment files need to be mounted in an image or test.

Assessment and Roadmap each have their own model endpoint and HTTP-permission settings.
They share the OpenRouter key when configured for that provider. HTTP is only for synthetic fixture providers in development stacks.
The regular Profile and Dashboard services make no model calls. The separate
[synthetic feedback demo](../../services/profile-service/FEEDBACK.md) has optional paid checks. Review remains a scaffold.

## Disposable Career flow verification

Export the [Gmail test account credentials](../../docs/testing.md#real-mongodb-and-full-stack-checks).
Run `python infrastructure/testing/run-career-flow.py` from the repository root.
It applies `compose.career-test.yaml` to a disposable project, uses
`--env-file /dev/null`, and cleans up its volumes. The test-only
factory provides controlled empty public retrieval and serves finite labelled SDK
responses over HTTP (`CAREER_LLM_ALLOW_HTTP` is set only in that override). Never apply
this override to a normal deployment. See [Career test instructions](../../services/career-service/tests/README.md#reproduce-the-complete-career-extraction-journey).

CV interview probing uses `CV_INTERVIEW_MAX_TARGET_ATTEMPTS` (default 1, range 1–5),
injected only into CV. It limits unproductive questions for an unchanged
experience/field/skill target; it does not force completion or cap the entire review.
The public `.env.example` documents it. Apply private values yourself in the central
deployment environment; no service-specific environment file is needed.
