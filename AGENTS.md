# AGENTS.md — elo

elo is a career-readiness planner for users in Singapore. This file is the working map for agents: rules, architecture, where things live, and how to verify. Detail lives in linked docs; verify against code before relying on any doc.

## Working rules

- Use the current checkout. Check Git status and branch before editing; preserve unrelated contributors' changes. Never push directly to `main`; if on `main`, suggest a new branch and implement on a separate one.
- Follow the requested scope and existing conventions. Avoid unrelated refactoring or new dependencies. Discuss material architecture changes, breaking APIs and destructive migrations before proceeding unless already authorised.
- Do not invent requirements or present placeholders as implemented features. Label unimplemented work.
- Do not add comments by default. Only comment where it describes what a critical function or non-obvious piece of logic does. Never use comments to explain or justify a design choice, record history, or restate the code.
- Commit or push only when asked.

## Architecture at a glance

Browser → **NGINX gateway** (`127.0.0.1:${GATEWAY_PORT:-8080}`) → Next.js frontend or a FastAPI service by `/api/v1/<prefix>`. Each data-owning service has its own MongoDB database and credentials on a private `database` network; services call each other only over HTTP on the private `backend` network (`http://<name>-service:8000`). Compose project name: `elo-profile`.

| Service (folder under `services/`) | API prefix | Database | Status | Owns |
|---|---|---|---|---|
| `profile-service` | `/api/v1/profile` | `elo_profile` | Live | Accounts, email/OTP, sessions, Stripe Premium access and bought roadmap weeks, onboarding, background, planning defaults, manual skill declarations |
| `cv-service` | `/api/v1/cv` | `elo_ingestion` | Live | Saved CVs and private originals, extraction, clarification, private CV conversations, CV selection |
| `career-service` | `/api/v1/career` | `elo_career` | Live | Canonical goal + chat, JD extraction, public research, discovery, Opportunity Intelligence, CV confirmation stamp |
| `assessment-service` | `/api/v1/assessments` | `elo_assessment` | Live | Evaluation (immutable versioned skill-gap comparisons) and roadmap Assessment (closing plans) |
| `roadmap-service` | `/api/v1/roadmaps` | `elo_roadmap` | Live | Study settings, calendar sync, adviser chat, LLM roadmaps, timed sessions, progress |
| `jobs-service` | `/api/v1/jobs` | `elo_jobs` | Live | Live Singapore employer-board search, self-reported application tracking and a development-only test employer |
| `socials-service` | `/api/v1/socials` | `elo_socials` | Pilot | Member profiles, expert listings, connections, messages, coffee-chat bookings, follow-up, reports and development-only events |
| `notification-service` | `/api/v1/notifications` | `elo_notification` | Live (v1) | In-app notifications: list, unread count, read, delete/clear; private token-guarded create for other services |
| `dashboard-service` | `/api/v1/dashboard` | none (stateless) | Backend only | Progress aggregation from Roadmap/Assessment |
| `review-service` | `/api/v1/reviews`, `/api/v1/review-schedules` | — | Scaffold | Planned pace reviews; not routed by the gateway (404); the only service allowed an empty test suite |

Service-to-service dependencies (through APIs only, with the owner's revocable bearer for user requests):

- Profile → every other data-owning service for account deletion through `DELETE /internal/v1/<prefix>/account`. Include any new store of owner data. Private admin record and presence reads use a separate token.
- Profile → CV (validate matched source evidence); CV → Profile (session, declarations, confirmed additions), CV → Career (confirmed goal for clarification and Pip review cleanup on CV deletion)
- Career → Profile (session/onboarding), Career → CV (saved CV evidence), Career → Roadmap/Jobs (best-effort live reads, owner-authorised task and application-status writes, and Roadmap-page adviser messages for the Pip helper)
- Assessment → Profile/CV/Career (including interview-prep reads); Profile/CV/Career → Assessment (legacy inputs-changed acknowledgement); Roadmap → Assessment (including internal roadmap Assessment) and Profile (including confirmed practice evidence writes and bought-week spends); Dashboard → Profile/Roadmap/Assessment
- Jobs → Profile (session and declarations). Recommended ranking also reads Career (current goal) and CV (selected skills). The development application pilot reads the chosen CV through its API.
- Socials → Profile (session and onboarding), Career (current goal for expert and member matching). Development event discovery also reads the Skills Profile through CV.
- Notification → Profile (session and onboarding); Roadmap and Socials → Notification (best-effort, after commit) only through `POST /internal/v1/notifications` with `X-Notification-Token` (`NOTIFICATION_INTERNAL_TOKEN`), keyed by Profile account `id`
- Full table and rationale: [service boundaries](docs/architecture/service-boundaries.md). Private `/internal/v1` routes are never exposed by the gateway.

MongoDB 8.2 runs locally with one-shot `mongodb-*-init` containers that run `infrastructure/mongodb/init-*.js`. Production DB proposal is MongoDB Atlas, external to containers.

Analytics: self-hosted `umami` with its own PostgreSQL (`umami-db`, daily `umami-retention` purge); the gateway exposes only `/analytics/script.js` and `/analytics/api/send`.

Model inference uses the OpenAI Python SDK with OpenRouter defaults (shared `OPENROUTER_API_KEY`/`OPENROUTER_MODEL`, per-service overrides `CAREER_/CV_/ASSESSMENT_/ROADMAP_LLM_*`). Career public research uses native web search directly through the OpenAI Responses API (`CAREER_RESEARCH_*`). Opportunity Intelligence sends one search request per uncached category, up to five for a full report. CV's interview input gate, the Assessment Skills Helper safety check, Pip's page-help and next-week detection, and the Roadmap side chat's next-week and Free curation-window routing use the OpenAI Decisions API (`CV_DECISIONS_*`, `ASSESSMENT_DECISIONS_*`, `CAREER_DECISIONS_*`, `ROADMAP_DECISIONS_*`). Tests use synthetic providers; live-model quality is unverified.

## Where things are

```text
apps/frontend/               Next.js 16 App Router, React 19, TS. Routes: src/app/{(auth),(setup),(workspace)}
  src/features/<domain>/     Feature UI/logic (assessment, auth, calendar, career, career-assessment,
                             cv-ingestion, dashboard, jobs, profile, reviews, roadmap, chats-socials,
                             events, community-events)
  src/lib/api/               Typed API clients per service (keep in sync with contracts/)
  src/styles/ + public/      elo theme tokens (elo-theme.css), bundled fonts, brand assets
  tests/                     Playwright e2e; unit tests (Vitest) sit beside source as *.test.ts(x)
services/<name>-service/     FastAPI app in app/ (api, core, domain, repositories, schemas, clients,
                             workflows/workers where relevant); tests in tests/; pyproject.toml
  README.md                  Short: purpose + endpoints by capability.  SPEC(IFICATION).md: detailed spec
packages/elo-shared/         Shared Python lib `elo_shared` (skill identities/groups, model SDK/errors,
                             dates, runtime, API-contract helpers). Installed editable by every service
contracts/api/               OpenAPI per service (*.yaml) + JSON Schemas in models/. Source of truth for schemas
infrastructure/
  docker/                    compose.yaml (active stack), compose.dev.yaml (hot reload), compose.test.yaml,
                             compose.career-test.yaml, dev-shell.sh (`dc` helper), .env.example, README.md
  gateway/nginx.conf         Route table and per-route body-size limits
  mongodb/                   init-*.js database/user bootstrap, Atlas guidance
  umami/                     Daily analytics retention purge
  testing/                   Synthetic fixtures/smoke scripts (career, CV, planner)
docs/                        App-wide docs only: setup.md, testing.md, api/README.md, architecture/ (+ diagrams/),
                             design/ (visual system, canvas)
outputs/                     Historical deliverables (may describe old PostgreSQL design) — not current
work/                        Git-ignored scratch/reports — not source
tools/lint/                  Service, gateway and repository checks, Ruff + elo quick-fix checker,
                             per-service baselines (baselines/*.json), checker tests
.github/workflows/ci.yml     CI definition
```

Key documents (read only what the task needs): [README](README.md) · [architecture](docs/architecture/README.md) · [service boundaries](docs/architecture/service-boundaries.md) · [API route map](docs/api/README.md) · [setup](docs/setup.md) · [testing](docs/testing.md) · [frontend](apps/frontend/README.md) · [design](docs/design/README.md) · [Docker](infrastructure/docker/README.md) · [gateway](infrastructure/gateway/README.md) · per-service `README.md`/`SPEC.md`.

Stale items to ignore: `*.egg-info` dirs (including `coachify_*` names from before the rename) and `.claude/worktrees`. Do not treat them as current.

## Architecture and safety rules

- Follow [service boundaries](docs/architecture/service-boundaries.md). Keep domain logic in backend services; the frontend only displays and calls APIs. Access another service's data through its API, never its database.
- For CV, JD/skills-analysis or roadmap changes, consult the [collections](docs/architecture/diagrams/mongodb_collections_uml.mmd), [embedded objects](docs/architecture/diagrams/mongodb_embedded_objects_uml.mmd) and [service architecture](docs/architecture/diagrams/dockerised-mvp.puml) diagrams. Reconcile with code and contracts; update affected diagrams when services change.
- Skill identity is `canonical_skill_id`; display categories come from `elo_shared.skill_groups`, are derived on read, and are never stored or compared.
- Keep schemas, OpenAPI contracts (`contracts/api/`), backend schemas and frontend types in step. Contract tests compare full generated OpenAPI documents.
- Enforce authentication, ownership and input validation in the backend. Handle failures, retries and concurrent updates (version/CAS checks) without losing data.
- Adding or changing a route: update the service, `infrastructure/gateway/nginx.conf` (route and body limit), `contracts/api/`, the service README, `docs/api/README.md`, and the frontend client in `src/lib/api/`.
- Treat uploads, external content and model output as untrusted; validate before use or storage. Keep secrets and personal data out of Git, bundles, logs and fixtures; use synthetic test data. Keep databases and internal APIs private and credentials out of images.

## Configuration

- Centralise all user-configurable deployment variables in `infrastructure/docker/.env`. Document every active variable in `infrastructure/docker/.env.example` with safe defaults and blank secrets; update the template and the relevant Compose injection whenever configuration changes. No root-level or service-specific env files. Fixed internal wiring (service URLs, Mongo URIs/databases, upload paths) stays in Compose; inject each setting only into services that need it.
- Agents may read, edit and validate the public `.env.example`. Never read, edit, load or indirectly inspect private env files (including `infrastructure/docker/.env`) or their contents. Give the user instructions for private values; use explicit synthetic settings and isolated resources for verification.

## Run and verify

Tooling: Node.js 24, Python 3.12 (pinned in `.python-version` and CI; the system `python3` may be newer, so create venvs with 3.12), Docker Compose. No formatter is configured; follow `.editorconfig` (LF, 2-space indent, 4 for Python) and match surrounding code. Career-service `app/` is linted by Ruff plus the elo quick-fix rules against a shrink-only baseline ([lint](tools/lint/README.md)); never add inline suppressions or grow the baseline. Roadmap runs Ruff and vulture from `services/roadmap-service` after installing `.[lint]` (`python -m ruff check app` and `python -m vulture`). Every other service runs vulture from its folder (`python -m pip install vulture==2.16 && python -m vulture`, configured in its `pyproject.toml`); remove unused code rather than adding names to `ignore_names`, which is only for framework-read names.

```sh
# Stack (from repo root; the user supplies the private .env)
source infrastructure/docker/dev-shell.sh      # defines `dc` = compose + dev hot-reload override
dc up -d --build                               # gateway at http://127.0.0.1:8080

# Frontend (from repo root)
npm ci
npm run typecheck --workspace apps/frontend
npm run test --workspace apps/frontend         # Vitest
# For a change that needs browser coverage, pass the affected specs or cases.
npm run test:e2e --workspace apps/frontend -- tests/e2e/career-goal.spec.ts

# Backend (per service, from services/<name>-service)
python -m pip install -e ../../packages/elo-shared -e '.[test]'
python -m pytest

# Repository checks and Career lint (from repo root)
python -m pip install -r tools/lint/requirements.txt
python -m pytest tools/lint
python tools/lint/quickfix_check.py services/career-service           # add --prune after fixing a baselined violation
```

- Mongo integration cases in Profile, CV, Career, Assessment, Jobs, Socials and Notification need a disposable MongoDB (`MONGODB_TEST_URI`). Ordinary unit tests do not. Career needs its tiktoken tokenizer cache (see CI). Full-stack browser journeys and fixtures: [testing](docs/testing.md), `compose.test.yaml`, `infrastructure/testing/`.
- Run local checks for the code and behavior you touched. Use targeted Vitest or pytest checks for isolated logic. When a user journey or browser behavior needs verification, run the affected cases with the checked-in Playwright runner and its one-worker default. Skip browser runs for changes with no browser impact. Install Chromium only if the selected check needs it and it is missing.
- When agents share a host, group related Playwright cases in one invocation so they share a build. Have one worktree run combined stack checks. Under memory pressure, separate VM rehearsals from Docker builds. If a long run is interrupted, hand off the revision, commands, completed checks and pending work so the next agent can resume and recheck anything affected by later edits.
- CI (`.github/workflows/ci.yml`) runs Career and Roadmap static analysis, vulture for every service, frontend typecheck/unit, the full fixture and integration Playwright suites, a backend test matrix, shared-package tests (via the assessment job), and Mongo integration jobs. Leave full browser runs to CI unless the change spans many journeys or the user requests one. Changes to `elo-shared` affect every service: run more than one service's tests.
- For logic changes, add meaningful coverage and keep fixing/rerunning relevant tests until they pass. Never remove, skip or weaken valid tests to get a pass; report blockers honestly. Report exact current results, not historical totals.
- Review the final diff for unintended changes and secrets. Report changes, checks actually run and remaining limitations.

## Conventions

- Backend: FastAPI + Pydantic schemas; repositories wrap Mongo access; clients wrap calls to other services; long work runs in workers/workflows (LangGraph in CV, Career and the Roadmap chat). Follow the layout of the neighbouring service.
- Frontend: feature-folder structure; use the elo theme tokens (no ad-hoc colours); no runtime font requests; unimplemented actions show empty states and make no API calls.
- Frontend env: `GOOGLE_CLIENT_ID` is public and used in the build; no secret may reach a browser bundle.
- Product decisions already made (see memory/design docs): commercial product, Singapore first, users apply for real jobs on employers' sites (only the local test employer receives synthetic applications through elo), no Adzuna.

## Git workflow

- Branch from `main` as `feat/<topic>`, `fix/<topic>` or `chore/<topic>`; open PRs into `main` (CI runs on PRs, pushes to `main` and merge queue).
- Commit subjects are short imperative sentences in sentence case, no type prefix (e.g. "Keep partly verified CV extractions and flag unverified sections"). Keep commits focused.

## Gotchas

- Python 3.12 and newer print different HTTP status phrases for 413/422; Assessment/Roadmap contract tests fix them explicitly. Do not regenerate OpenAPI snapshots on another interpreter without checking.
- CI Mongo jobs use `ubuntu-22.04` and `mongo:8.2` for kernel compatibility (see `docs/testing.md`).
- Career needs the `o200k_harmony` tiktoken encoding cached before network-isolated tests (`TIKTOKEN_CACHE_DIR`).
- Uploads: CV files and Career document imports are capped at 2 MiB. Their upload routes have a 3 MiB gateway limit for multipart overhead.
- Existing installs keep old private env values and volumes; changing `.env.example` does not change a private `.env`, and renamed defaults do not migrate volumes (see `docs/setup.md#renamed-installations`).
- Frontend tests run against synthetic fixtures; unavailable services render empty states rather than errors.

## Debugging

- Use `dc logs -f <service>` after `source infrastructure/docker/dev-shell.sh`. Browser integration tests use a [dedicated Gmail inbox](docs/testing.md#real-mongodb-and-full-stack-checks).
- Inspect data only through service APIs or a disposable Mongo started for tests; never point tests or scripts at a personal database or inspect the private `.env`.
- Reset local data: `dc down` keeps volumes; removing volumes deletes accounts, CVs and goals, so ask the user first.

## Glossary

- **Career goal**: the one autosaved canonical goal and chat per account (Career). **Confirmation stamp**: the user's explicit confirmation of an exact goal and selection revision, required before CV clarification uses the goal.
- **Skills Profile** (`/cv`): summary of CV and manual skill evidence. **Manual declarations**: Profile-owned skills the user states without a CV.
- **Opportunity Intelligence**: Career's cited five-category research on a role. **Discovery**: conversational flow that researches a career direction and updates the goal.
- **Evaluation**. Immutable, versioned comparison of CV and Profile evidence against the career goal and interview research.
- **Assessment**. Roadmap-only closing plans for job skill and interview preparation gaps.
- **Roadmap**: LLM-generated study plan with timed sessions and an adviser chat.
- **CAS**: compare-and-swap version checks used to reject stale writes.

## Documentation

- Update affected docs and links when behaviour, endpoints, configuration or implementation status changes.
- Keep `docs/` application-wide. Do not recreate `docs/development/` or Postman collections. Service-specific specs belong in the service folder.
- Keep service READMEs short: purpose, then endpoints grouped by capability; label unimplemented features; do not invent endpoint paths.
- Keep `docs/api/README.md` to a prefix → purpose → service-folder map with status. Keep detailed schemas in `contracts/api/`; avoid duplicate endpoint catalogues.
- Keep this file concise: durable rules, navigation, architecture and verification only. Link rather than copy; feature status belongs in specs and READMEs. Add commands only after verifying them.

## Jira (only when explicitly requested)

- Consult Jira only when the user explicitly requests it. Access only `coachifyy.atlassian.net`, project `SCRUM`.
- Preserve identifiers and Epic → Story → Subtask parents. Avoid duplicates; change sprints, assignees or status only when authorised.
