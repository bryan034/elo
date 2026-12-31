# Tests and CI

## Current state

The profile slice has component, browser and API tests plus real MongoDB integration.
Career has preview/AI/contract/workflow tests; CV has parser, saved-operation, interpretation, owner/mutation, conversation and handoff tests. Only the unimplemented Review service may pass with an empty suite. Implemented services must collect tests.
See [application setup](setup.md) and the affected service README for setup and service details.

## Good tests

These are regression checks to preserve when consolidating tests. A replacement
should still fail for the original defect. The links identify the affected
suites and the change that fixed each problem.

| What to protect | Evidence |
| --- | --- |
| [CV picker Escape](../apps/frontend/tests/integration/cv.spec.ts) after focus moves, and [upload access](../apps/frontend/tests/integration/cv-chat.spec.ts) during a blocked Evaluation | [#102](https://github.com/bryan034/elo/pull/102), [#181](https://github.com/bryan034/elo/pull/181) |
| [Career previews](../apps/frontend/tests/integration/career-goal.spec.ts) with AI disabled, [chat without research findings and reduced motion](../apps/frontend/tests/e2e/career-goal.spec.ts) | [#222](https://github.com/bryan034/elo/pull/222), [#190](https://github.com/bryan034/elo/pull/190), [#382](https://github.com/bryan034/elo/pull/382) |
| [Pip's accessible name](../apps/frontend/tests/e2e/roadmap.spec.ts), [mobile tooltip bounds](../apps/frontend/tests/e2e/cv.spec.ts) and [chat height](../apps/frontend/tests/e2e/chat-height.spec.ts) | [#155](https://github.com/bryan034/elo/pull/155), [#238](https://github.com/bryan034/elo/pull/238), [#346](https://github.com/bryan034/elo/pull/346) |
| [Public Compose settings](../services/career-service/tests/test_environment_contract.py) match deployed inputs | [#305](https://github.com/bryan034/elo/pull/305) |
| [Evaluation freshness](../apps/frontend/src/features/assessment/comparison.test.tsx) keeps stale or updating skill matches out of the UI | [#245](https://github.com/bryan034/elo/pull/245) |
| [Workspace reads during goal replacement](../services/career-service/tests/test_workspace.py) preserve the active session and replay | [805d14e4](https://github.com/bryan034/elo/commit/805d14e4) |
| [Career research after an edit](../services/career-service/tests/test_workspace.py) survives a summary change and refreshes for a new location | The [synthetic extraction journey](../apps/frontend/tests/integration/career-extraction-flow.spec.ts) exposed a 409 on reload when a London goal reused Singapore research. |
| [Opportunity research](../services/career-service/tests/test_opportunity.py) and [confirmed Discovery goals](../services/career-service/tests/test_discovery.py) avoid unnecessary searches | A skill edit triggered five new provider requests. A summary edit started research on a goal with no attached report. |
| [Current Evaluation](../services/roadmap-service/tests/test_generation_evaluation.py), [first-week consent and replay](../services/roadmap-service/tests/test_first_week_consent.py), [practice update ordering](../services/roadmap-service/tests/test_practice_sync.py) | [9f77a8e5](https://github.com/bryan034/elo/commit/9f77a8e5), [bf7476d6](https://github.com/bryan034/elo/commit/bf7476d6), [66c18f2c](https://github.com/bryan034/elo/commit/66c18f2c) |
| [Profile cleanup after losing the session](../services/profile-service/tests/test_account_deletion.py), [publication](../services/socials-service/tests/test_applications.py) and [booking recovery](../services/socials-service/tests/test_bookings.py) during erasure | [2a9af9b5](https://github.com/bryan034/elo/commit/2a9af9b5), [89cc0273](https://github.com/bryan034/elo/commit/89cc0273), [3d2246fa](https://github.com/bryan034/elo/commit/3d2246fa) |

## Synthetic feedback

Follow the [Profile demo guide](../services/profile-service/FEEDBACK.md) for
the isolated Settings journey and the separate console smoke test.
`test_feedback_agent.py` scores the offline simulator on labeled synthetic
inputs. `test_feedback_scope.py` covers mixed tasks, credential masking and
tool permissions. `test_feedback_live.py` and `test_feedback_decisions.py` use
mocked HTTP. `test_feedback_mongo.py` requires a disposable MongoDB isolated
from all demo volumes. The launcher smoke test checks restricted instructions
and a sourced explanation without calling either paid provider.
The targeted Playwright specs are `tests/e2e/product-feedback.spec.ts` and
`tests/e2e/account-deletion.spec.ts`. They use browser fixtures.

## Suite maintenance

Assessment and Roadmap contracts compare the complete generated OpenAPI document.
Their shared API factory fixes error descriptions explicitly because Python 3.12
and newer interpreters use different HTTP status phrases for 413 and 422.
The planning integration journey checks Profile defaults through the Roadmap
workspace response and adviser opening, then returns through Profile to edit them.

Preserve checks for distinct behavior and boundaries, including cross-service contracts. If a UI journey is replaced, retain its useful ownership, draft, retry and validation assertions against the new flow. Do not weaken or remove valid failures to obtain a pass. Historical discovery totals and earlier passing logs are not evidence for the current merged tree; report exact current results separately.

Profile compares the published UTF-8 OpenAPI document with the complete generated schema.
The goal-confirmation browser journey holds the concurrent workspace refresh while
checking the stale-revision guard, then releases it after the explicit reload.
This preserves the guard assertions without racing the normal focus refresh.

Full-stack onboarding journeys finish on `/career-goal` and use the Home link
to reach the dashboard. Saved background assertions live on My profile. Career
requirements are reviewed under About the role. Baseline Profile planning defaults
are tested through the standalone `/profile/edit` route; the profile summary links
to Roadmap’s separate planner settings. The C-series completion journey checks the
visible eligibility card on About the role before returning to Skills needed to
confirm the exact goal revision for CV review.

Full-stack CV chat journeys enter guided review from a fresh upload or reopen a
saved CV from the Your CV card on Skills Profile. Detailed correction journeys
open Upload new CV and Manage saved CVs, waiting for the saved selection to load
before toggling the library disclosure. Manual intake starts from Build through chat. The
synthetic provider serves guided questions, manual
intake and a finite set of labelled semantic-evidence verdicts; unsupported claims
and unrelated source blocks are rejected. Manual intake stays a draft until Save
profile publishes it, and outage/retry checks retain the original saved turn.
Chat sends wait for the preceding saved action to finish, including the next
question prepared after a skip; the earlier CV write alone is not completion.
Pending review status remains visible, and a newer draft cannot be submitted until
the preceding turn finishes. Mobile account/CV journeys expand the sidebar before
using its controls. The multi-source partial-failure journey creates a legacy
conversation through the API before resuming its unfinished actions in the UI;
that path still verifies interpreted evidence, while current interview answers
reuse their admitted interpretation. All retry and source-preservation assertions
remain in that journey. Reload snapshots wait for the parent interview planner
as well as the correction action. The synthetic planner moves to another topic
when its two-question budget is exhausted, and explicit project corrections
stay bound to that project after the focus moves.
Deterministic refresh races cover both manual intake and CV review: an older source
snapshot cannot erase a concurrently published question, while fresh reads still
invalidate questions after their source changes.

## Local commands

Use Node.js 24 and Python 3.12. From the root:

```sh
npm ci
npm run typecheck --workspace apps/frontend
npm run test --workspace apps/frontend
```

For local browser verification, select the specs or individual cases that cover
the changed behavior. For the default headless runs, install the same shell
as CI with `npx playwright install --only-shell chromium` if it is missing.
Use `npx playwright install chromium` when you need a headed browser. From the root:

```sh
npm run test:e2e --workspace apps/frontend -- tests/e2e/career-goal.spec.ts
npm run test:e2e --workspace apps/frontend -- --grep 'URL imports keep running'
npm run test:e2e --workspace apps/frontend -- --list
```

Put the file filter first when passing Playwright options. Append `:line` to a
spec path to select a case. `--list` shows the tests without starting Next.js
or Chromium. The runner rejects an empty selection before building. A selected
run builds and starts Next.js on port 3000 and uses one Chromium worker by default.
Local browser runs limit Next.js build workers and Turbopack parallelism to two.
Local Vitest runs also default to two workers. These limits apply per run, so
combine related cases in one command and run one browser command at a time
across worktrees to avoid competing builds and port conflicts. CI runs the full suite. To run it deliberately on your machine,
use `npm run test:e2e --workspace apps/frontend -- --all`.

The fixture runner enables the Events and Jobs pilots for the test build. To check their production isolation, run `npm run test:e2e --workspace apps/frontend -- tests/e2e/mobile-layout.spec.ts --grep "Events and Jobs respect"` with `NEXT_PUBLIC_ELO_PRODUCTION=1` set for that command. The same case checks navigation in both viewport sizes, HTTP 404 responses and the missing-page view for disabled deep links, and the absence of background requests. This test setting does not change Docker or enable any API.

Browser tests cover public entry, nonce-bound Google access, session reload/logout, workspace editing and mobile layout using boundary fixtures. A separate full-stack browser job exercises the actual gateway, profile service and disposable MongoDB.

For each service, create an isolated Python environment, then run from its directory:

```sh
python -m pip install -e ../../packages/elo-shared -e '.[test]'
python -m pytest
```

Each service's `tests/` directory is the pytest discovery root. Local unit tests
do not need MongoDB. Set `MONGODB_TEST_URI` only for a disposable test database.

## Automation

`.github/workflows/ci.yml` runs on PRs targeting `main`, every push to `main`
(including merges), merge-queue checks, and manual dispatch. An active run on
`main` finishes even when more commits land. Only the newest pending run for
`main` waits its turn, so intermediate queued runs can still show as cancelled.
New commits on a PR cancel its earlier runs.

The backend matrix runs each service independently. Profile, Career, Jobs and
Socials run their complete suites once with disposable MongoDB. This includes
their in-memory cases. Notification runs twice because the same fixture switches
between a mock and a real database. Roadmap has a separate static analysis job.
The other nine Vulture checks share one runner and run from their own service
directories. A failed scan fails the job after every service has been checked.
Tracked-file checks share one checkout.

The `frontend-unit` job runs TypeScript and Vitest, including checks for
[production CSP and bundled fonts](../apps/frontend/tests/unit/browser-boundaries.test.ts)
and [Calendar reminders against both Jobs contracts](../apps/frontend/tests/unit/job-calendar-contract.test.ts).
Playwright browser jobs use a production Next.js build. Unit and browser test discovery are separate.
There are no path filters that could skip required jobs. The final `Test gate` fails
if any test job fails, is cancelled, or is skipped. Fixture browser reports and failure
traces are uploaded for seven days; use synthetic data because artifacts may contain
page content. CI uses four pytest workers for both CV suites and the Career
MongoDB suite. The MongoDB suites isolate test data in disposable databases.
The CV and Notification MongoDB jobs select only cases with the `mongo`
fixture ID (`-k mongo`). The backend jobs cover the memory variants and the
checks that use neither store. Run Notification with `MONGODB_TEST_URI` set
to exercise its real store. Leave it unset for the in-memory variant.
The fixture browser tests run in two shards, each against its own production
build; the `Frontend browser tests` check passes only when both shards pass.
Each of the three full-stack Playwright shards starts its disposable MongoDB,
builds service images and installs browser dependencies in parallel. All three
must succeed before the remaining services start. Each stack runs one browser
worker. CV uploads retry a gateway 429 until the per-IP upload bucket
refills, instead of sleeping a fixed interval before every upload.
The `lint` job runs `python -m pytest tools/lint`, including
[service and gateway boundaries](../tools/lint/test_service_boundaries.py)
and [repository checks](../tools/lint/test_repository.py) for documentation references,
the public template and the empty Career baseline. It also runs Ruff and the elo
quick-fix rules over Career `app/` code. New violations and fixed-but-unpruned
baseline entries fail the job. See [lint](../tools/lint/README.md).

MongoDB-backed jobs (the four database entries in `backend`, `analysis-integration` and
`local-ui-integration`) use `mongo:8.2` on `ubuntu-22.04` for kernel compatibility.
Verify the image starts on the replacement runner before changing that pin.
See the [runner image inventory](https://github.com/actions/runner-images/blob/main/images/ubuntu/Ubuntu2204-Readme.md).

## GitHub enforcement (repository administrator)

After this workflow has run on a PR:

1. Open repository Settings → Branches and add protection for `main`.
2. Require a pull request before merging.
3. Require status checks to pass; select `Test gate` from this workflow.
4. Require branches to be up to date before merging.
5. Disallow bypasses, force pushes, and deletion as appropriate for the team.

Availability depends on GitHub plan/repository visibility. Workflow files alone do
not enable branch protection. Push events verify merged code after the merge;
required PR checks are what prevent failing code from merging in the first place.
Local CI configuration does not publish a branch or modify GitHub settings.

## Real MongoDB and full-stack checks

Set `MONGODB_TEST_URI` to a disposable MongoDB instance when running the profile
suite to include database tests. They create/drop randomly named databases such as
`elo_test_*` and `elo_accounts_test_*`. Never use a production connection for tests.
[Account tests](../services/profile-service/tests/test_accounts.py) cover duplicate
signup and verification code expiry and guess limits. [Mail tests](../services/profile-service/tests/test_mail.py)
check that a 503 frees the password reset send quota for retries.
[Access screen tests](../apps/frontend/src/features/auth/access-screen.test.tsx)
check the recovery link and delivery error. For end-to-end recovery, also verify
delivery and retry, unknown emails, reset code expiry and guess limits, concurrent
resets, authentication mode isolation and invalidation of sessions and the old
password without losing profile data.

The `local-ui-integration` job tests OTP delivery, account isolation, onboarding,
session revocation, and saved profile and planning data. When both
`ELO_TEST_GMAIL_ADDRESS` and `ELO_TEST_GMAIL_APP_PASSWORD` are available as GitHub
Actions secrets, Profile sends codes over Gmail SMTP to unique `+elo-…` aliases
and Playwright reads them over IMAP. Use a dedicated Gmail account with an
[App Password](https://support.google.com/accounts/answer/185833).

Runs without both secrets use Mailpit on the disposable Compose stack, including
fork and Dependabot runs. Playwright reads codes through Mailpit's loopback API.
Integration traces stay disabled to keep verification codes out of artifacts.

For a local run, export the same two variables in your shell and install
Python 3.12. Start a disposable Compose project with the settings from the
[CI job](../.github/workflows/ci.yml). Set `SMTP_USERNAME` and `SMTP_FROM` to
`ELO_TEST_GMAIL_ADDRESS`, and `SMTP_PASSWORD` to
`ELO_TEST_GMAIL_APP_PASSWORD`. Run Playwright against that project's gateway.

```sh
cd apps/frontend
ELO_TEST_COMPOSE_PROJECT=elo-integration-test \
  PROFILE_E2E_BASE_URL=http://localhost:8081 \
  npx playwright test --config playwright.integration.config.ts
```

Set `ELO_TEST_COMPOSE_PROJECT` to the disposable project's name so the Career
fixtures reach the right database. Boundary-fixture browser tests use
`NEXT_PUBLIC_GOOGLE_CLIENT_ID=test-client.apps.googleusercontent.com`, a test-only
public identifier, when running `npm run test:e2e --workspace apps/frontend`.

## Career input/previews

Run Career pytest from `services/career-service` in a separate virtual environment.
Provision its tokenizer cache before the suite enables network isolation:

```sh
python -m pip install -e ../../packages/elo-shared -e ".[test]"
export TIKTOKEN_CACHE_DIR="$(mktemp -d)"
python -c "import tiktoken; tiktoken.get_encoding('o200k_harmony')"
python -m pytest
```

The provisioning command downloads the vocabulary used by the pinned tokenizer;
reuse an already populated `TIKTOKEN_CACHE_DIR` when running offline. The Career
backend job provisions it into a disposable runner cache after dependency installation
and before pytest. Do not collect Profile and Career together
in one Python process because both use an `app` package. The shared Career harness
clears inherited application database, provider and tracing settings before collection
and each test; only `MONGODB_TEST_URI` remains an explicit disposable-database opt-in.
Default HTTPX/Requests transports and the preview socket connector are blocked.
Tests inject synthetic settings and mock transports after setup; use an already
populated `TIKTOKEN_CACHE_DIR` because tokenizer downloads are blocked too.
Frontend tests cover
three methods, Unicode, failure recovery, method-switch races and temporary state.
The full-stack Career browser test uses a disposable Compose stack and the same
Gmail or Mailpit setup described above. Its model and Career sources are synthetic.

## AI and analysis contracts

The Career suite tests the OpenAI-compatible adapter through fake HTTP responses;
no live key, external provider calls or billing are needed. Career and CV each
validate the exported MongoDB schemas. Their `MONGODB_TEST_URI` tests create/drop
random `elo_analysis_test_*` / `elo_cv_test_*` databases, checking real
BSON, indexes, private ownership and idempotent/versioned writes. Use only a
disposable MongoDB. Career runs with MongoDB in the `backend` matrix. CV runs
its database-dependent cases in `analysis-integration`.

J08/J09 add fake-provider + real MongoDB flow tests, CV API ownership checks,
component/browser adaptive chat and JD handoff checks, and a full-stack confirmed-goal reload
check. The disposable Compose test stack also needs `CAREER_DB_PASSWORD` and
`CV_DB_PASSWORD`; CI supplies synthetic values. Real provider credentials are never
used by automated tests. Goal-flow tests create/drop `elo_goals_test_*` DBs.

JD review tests use synthetic AI outputs for semantic supporting summaries,
labelled inferences, structured job fields and URL metadata, context-only chat,
proposal approval, invalid history, empty results and recoverable failures. They
verify raw JD text is excluded from chat requests and unknown requirements are not
promoted to employer facts; they do not establish live-model extraction accuracy. Browser coverage checks
automatic document reading, the shared chat and explicit proposal approval. Session compatibility checks verify draft-preserving revalidation, explicit retry and actual authentication expiry. The upstream idle-activity component is not mounted by the merged workspace; its standalone tests do not establish an active inactivity policy.

Docker hot-reload verification uses an isolated Compose project with `/dev/null`
as its environment-file source and explicit synthetic settings. A disposable client
component verifies an edited label updates through the gateway HMR socket while
preserving a counter and avoiding page navigation. Temporary API probes verify
Python edits reload in Profile, Career and CV. Probes are restored/removed afterward;
no private environment files or live account data are used. The production frontend
Docker target is built separately to check that the dev target remains opt-in.

For J02–J04, check saved review editing, reset/cancel, atomic skill/condition reclassification,
source/metadata provenance, mapping-pending states, guarded confirmation, version
conflicts and immutable history. Career workspace tests use random
`elo_workspace_test_*` databases. Browser fixtures cover extract → chat proposal →
automatic save → reload → latest goal, including mobile layout. External AI
remains mocked; these checks do not establish live-model semantic accuracy.

The Local UI and MongoDB job logs service failures and keeps browser tracing disabled.
Its Career preview journey runs with AI disabled and checks that
`/workspace/jd` returns a running 202 operation, then
the owner-scoped operation poll returns `503/not_configured`. The UI shows a fixed
disabled-AI alert, preserves retry controls and disables chat; no review is saved. It does
not depend on introductory wording or use live provider credentials.


Career J05/J10/J12/J13 checks cover importance/reset identities, advisory generation,
exact selection versions, owner isolation, shared public research reuse, leases,
immutable history and failed refresh recovery. API source connectors and AI are
synthetic fixtures; no live source API or model accuracy is claimed. An unconnected
source API is tested as unavailable. Frontend checks cover the shared skills review,
read-only historical evidence, retry preservation and mobile layout. Run Career
with a disposable `MONGODB_TEST_URI` to include these database-backed tests.

Skills Profile CI also runs `npm run lint:skills-profile --workspace apps/frontend` from the
repository root. From `services/cv-service`, install `.[lint]` and run `python -m ruff check app`
to check for imports inside functions.


LangGraph single-workspace checks use real disposable MongoDB with synthetic models
and synthetic model and web search HTTP responses. They cover automatic current-goal saves, session
replacement, stale-session/owner rejection, saved-goal chat during research failures, persisted
checkpoints, quota pause/resume without repeating searches, no-findings and expiry.
Token-limit tests verify large and concurrent model requests without a local
minute quota, provider retry delays and bounded output. Browser checks cover the
new single-chat flow and mobile evidence. No live model/search credentials are used.

Research checks cover cited summaries, invalid references, output limits, public
query scope, cache policies, and summary persistence in MongoDB.

Career overview coverage checks category membership, research-in-progress display,
CV assessment absence versus service failure, guided refinement, safe goal replacement
and reload restoration. `career-overview.spec.ts` exercises the desktop/mobile flow
through CV-page navigation using synthetic providers. Backend assessment-status tests
verify authentication/no-store, owner filtering, empty/pending/failed/succeeded CVs
and unavailable upstream snapshots without database or model writes.

[Opportunity Intelligence tests](../services/career-service/tests/test_opportunity.py)
use a disposable MongoDB and the real search client with a mock transport. A full
uncached run sends five requests, one per category, with one web search allowed
per request. The tests verify public-only input, source URL safety, owner access,
reuse for equivalent goals and a chat overview from the saved report without
another model call. A category refresh requests just that category. After a
provider error, retry reuses the saved goal and four successful categories.
Also check malformed answers, timeouts, interrupted workers, resuming a saved
answer or a run blocked by an allowance, cache expiry, idempotent refresh,
provider-attested links and one page supplying evidence for several categories.
Foreground extraction regressions cover reconnecting an identical JD under a new
key during a 600-second simulated quota wait, replay/ownership checks, safe
different-input conflicts and chat navigation retaining its request key. A Chromium
journey leaves/reopens pending extraction and reaches the saved goal without 409s.
The shared synthetic harness blocks provider transports. Live-provider
evaluation needs a separately authorized isolated setup. Frontend unit/browser checks cover
source/confidence/date transparency, partial status and category-only refresh.

Career Discovery tests cover broad/specific directions, automatic research for a
clear direction, owner/version/idempotency boundaries, source quotations, stage mismatch,
deduplicated listing frequencies, limited/no evidence, provider errors, quota recovery,
immutable refresh evidence, interrupted conversation-commit recovery with payload-bound
checkpoint replay, and shared goal persistence without a CV. Frontend tests
cover the route chooser, the resume card, Start over (confirmation and restart body),
the six-topic rail, and direction confirm and more calls;
`career-discovery.spec.ts` checks the same journey and mobile width in Chromium.
Transcript/context regressions cover reload, duplicate-message replay, bounded memory
and recent context, messages during research, optional questions, scope changes and
re-synthesis before stale results can publish. Context-list checks retain the newest
distinct entries while validating every supplied entry before trimming. Provider
requests are mocked.


Career model tests use synthetic settings and HTTP responses. They check
`CAREER_LLM_MODEL`, ignore the retired key and restrict the shared OpenRouter
key to its provider. Search and Decisions use separate `CAREER_RESEARCH_MODEL`
and `CAREER_DECISIONS_MODEL` settings. These tests do not establish live-provider
access or extraction accuracy.

Schema compatibility regressions also check all stage projections and reject oversized
skills, condition arrays, names, evidence and experience ranges despite provider HTTP
success.


JD regressions hold full extraction open to prove no research starts before the goal exists.
A failed category can leave the workspace ready with missing fields listed under
`unretrieved`. Check that failed cached categories and older missing summaries
can recover while reusing valid work.
Frontend/component and browser checks hold back both initial summaries until both
results are ready, then verify that one assistant message contains the JD and research.
They verify owner-isolated progress, no raw-JD persistence, non-job document refusal,
unchanged goals on failure and refusal of unrelated tasks in question/refine modes.
Chat tests cover remaining on the chat route, fixed activity labels without provider
prose, typed summaries and continued questions; browser journeys open saved cards by
an explicit button after checking the chat summary. API artifacts include the additive
operation/workspace activity arrays; domain schema artifacts are unchanged.


Rejection regressions cover invalid-key/model/schema/parameter
errors, malformed bodies, safe API/log diagnostics and no schema-free fallback.
The [Docker-template check](../services/career-service/tests/test_environment_contract.py)
compares the public `infrastructure/docker/.env.example` with inputs from the base,
production and development Compose files, including references between settings.
Keep example secrets blank. The check needs no private environment files or live
provider credentials.

[Workspace tests](../services/career-service/tests/test_workspace.py) cover automatic
goal saves, in-place edits, version conflicts and recovery after goal replacement.
[Career response tests](../apps/frontend/src/lib/api/career-response.test.ts)
validate compact progress and lazy evidence separately from full reports.

### Career evidence and chat acceptance criteria

Check owner and version boundaries when fetching evidence on demand. Repeated
findings should keep their identity when summaries differ or corroborating
citations merge. Check each field's source limit, that a kept source stores only
the passages its findings cite and that a finding cut from an overlong page is
dropped. Verify distinct category explanations in the UI. Chat fixtures should
show retained findings in the overview and remove temporary progress on completion.

Use synthetic adapters for goal chat. Check summary citations, stale-goal rejection,
public-only follow-up queries and reuse of summary operations. Ambiguous questions,
off-topic messages and edits should not trigger searches. Mock the frontend summary
endpoint to verify completion and follow-ups.

Check grouped markers, approved URL normalization,
rejection of forged destinations, per-finding citation coverage, summary-only bounded
repairs, discarded-response privacy, owner-scoped failed-operation diagnostics and
operation IDs. Check that frontend API errors retain operation IDs. Synthetic
responses do not establish live-provider quality.

Exercise delayed saved-report reads, automatic summary startup,
finished partial coverage, report-read retry without paid research, concise selection of
saved key points and the exact final invitation appearing once. Verify that pending
categories remain blocked and summary context omits repeated quotations.

For structured summaries, check per-point fact references, unknown-reference rejection,
job-description/requirement citation registration, inline placement and deduplication,
plain-prose escaping and the real adapter's JSON/schema boundary. Include
balanced-parenthesis URLs, angle destinations and forged destinations in follow-ups.
Check that verified links sit in the paragraph or list item they support and that
escaped model links do not become active citations.

The [AI adapter tests](../services/career-service/tests/test_ai_adapter.py) check
that focused answers preserve fact references in a single provider response.
Also verify that grouped fact markers become inline verified links, unknown or
undeclared references are rejected, source URLs deduplicate within a claim,
fresh-search references resolve and expanded answers respect the reply limit.
In the interview list, check that links appear inside the stage they support.

## Saved CV checks

CV tests cover parsing restrictions, extraction/evidence validation, ownership,
durable worker processing and lease fencing, idempotency, correction overlays,
clarification answer/skip behavior, explicit selection and versioned capability
input. Profile capability tests cover account-field preservation, normalized
matching, explicit attachment/distinct declarations and concurrent retries.

The full-stack CV browser test additionally exercises the real HTTP model adapter
against a deterministic synthetic server. Start the disposable stack with both
`-f infrastructure/docker/compose.yaml` and
`-f infrastructure/docker/compose.test.yaml` and `--env-file /dev/null`. Supply
synthetic `MONGO_ROOT_PASSWORD` and all eight service database passwords from the
[CI integration job](../.github/workflows/ci.yml), including `CV_DB_PASSWORD`
and `CAREER_DB_PASSWORD`. The override uses a development-only HTTP
fixture and must not be used for personal CVs or production. It rejects sources
without the explicit synthetic marker. Generate the committed synthetic DOCX
fixtures with `python infrastructure/testing/make-cv-fixtures.py`. Compose also needs synthetic
`UMAMI_DB_PASSWORD` and `UMAMI_APP_SECRET` values, although this override does not start Umami.

The [saved CV journey](../apps/frontend/tests/integration/cv.spec.ts) checks extraction,
automatic activation of the ready upload, versioned handoff and cross-account access.
A failed upload leaves the active CV in place after reload. Also check manual entry
before upload, saved corrections after reload and exact-source reprocessing.
The clarification integration journey uses the canonical Career goal with explicit version-bound confirmation and real CV HTTP context requests: project/work answers, skill skips, reload, goal changes, reconfirmation and voluntary answers. It verifies preserved effective versions and owner isolation. These checks establish application behavior and contract
handling, not real-provider extraction quality; evaluate the configured model on
reviewed synthetic CVs before relying on its interpretation.

Profile compatibility adds unit and browser coverage for C-series drafts through session
revalidation, transient or malformed validation responses, explicit retry and
expiry/account changes. Healthy periodic checks remain silent; there is no new
inactivity lock. The real-service branch matrix covers students, National Service,
employment and both unemployment paths, including edits after a saved CV upload.
Its uploads are paced to the unchanged gateway limit of six per minute because
the synthetic accounts share one IP. Native browser cache eligibility and actual
model interpretation quality are not established by these checks.

## C-series interpretation completion

Clarification tests separate answer receipt, interpretation status and factual
resolution. Synthetic cases cover personal/team/observed/denied contribution,
explicit new personal skills, unknown values, independent supporting sources,
attribute preservation, partial dates, distinct follow-ups and effective no-ops.
Execution tests cover concurrent identical requests, live/expired interpretation
leases, bounded capacity and late-result rejection. Model output is tested for
wrong identities, unsupported excerpts, unrelated field changes and manufactured
date precision. These checks do not establish live-model semantic accuracy.

Source reconciliation tests retain both results, require explicit same-kind mapping,
preserve origin/history, and allow dismissal after the previous CV changes. Manual
attachment tests check project-derived skills, fingerprints, explicit detach/reattach
and semantic no-op refresh. Target-bound input checks exercise both target types and
version races without invoking an assessment or roadmap service.

## Saved CV conversation

The CV suite exercises the account-owned conversation store against both the
in-memory repository and disposable MongoDB. Coverage includes resumable and
manual-only conversations, ordered pagination, segment rollover, revision
conflicts, exact retries after a lost response, partial multi-action outcomes,
interrupted processing and recovery after a fact was saved but its chat receipt
was not. Listing history uses projected metadata rather than loading old message
bodies. Transcript activity is checked separately from evidence versions.

Routing and interpretation tests reject foreign source IDs, unsupported excerpts,
invalid actions and malformed or oversized provider responses. They preserve the
full user answer, including negation and team attribution, while appending bounded
source-linked clarification events. Session revocation during processing, stale
target/source context, provider capacity and storage limits are checked before
publishing facts. Corrections and manual additions still require explicit approval.

Frontend tests cover saved history, source choices, confirmation cards, async save
receipts, retries with the original mutation body, stale responses and account/CV
switches. The full-stack `cv-chat.spec.ts` uses the real local gateway, services and
MongoDB with the deterministic model fixture. Its journeys include rich answers,
questions without evidence changes, additional context, correction cancel/save,
reload/resume, skips, ambiguous references, stale cards
and partial failures. Existing saved-upload, Profile and Career journeys remain in
the suite. Boundary browser checks also cover unsent chat drafts through temporary
session failures and the absence of private CV content in browser storage.

Use synthetic accounts and documents for recordings. A recording of this fixture
workflow demonstrates interaction and persistence, not live-model interpretation
quality. Conversational quality and comparative usability still need evaluation
with the configured model and representative users.

## Canonical goal confirmation and compatibility

Career automatic save remains separate from version-specific CV acknowledgement. Confirmation tests must cover exact goal/selection/projection identities, edits between reads and CAS, switches, foreign ownership, changed mutation bodies and lost-response retries. A stale acknowledgement cannot confirm a newer goal. Generic requirements preserve original category/origin and AND/OR alternatives; location/eligibility is not silently converted into qualification evidence. Prior CV facts survive goal changes.

Career's saved-CV adapter tests preserve UUID/ObjectId references, original source identities, attribution, unknown proficiency, fractional months, conflicts and full evidence. More than 200 skills/excerpts are accepted within its existing 512 KiB document/streaming admission bound. Oversized data fails explicitly before unbounded decoding, without truncation. Public CV and internal Career schemas are checked separately. Mixed legacy UUID target/canonical ObjectId history and existing uniqueness indexes need non-destructive compatibility checks.

The integrated browser journey should save a canonical goal using synthetic fixture data, explicitly confirm its current revision through the real API, then use the saved CV conversation. Fixture seeding belongs only to a disposable test database, never an application auth bypass. Existing chat/upload/Profile journeys retain their original assertions through the new disclosures and current Career flow.

## Environment and evidence boundaries

Use disposable databases and synthetic documents/accounts. Never mount a personal
environment file into tests. Repository checks use the public Docker template only.
If a task limits template access to a clean tracked copy, run the permitted test in
an isolated checkout and keep local modifications out of that check. Never read,
load or inspect private environment files.

Use the stack’s `mongo:8.2` image on a supported kernel for disposable test databases. MongoDB 8.3 refuses startup on some Docker Desktop hosts with Linux kernels 6.19 and newer (SERVER-121912). Report the MongoDB and kernel versions used for database-backed checks.

The previous C-series captioned recording uses synthetic models and the pre-integration build. It is retained as a workflow reference, not proof of the merged Career confirmation flow or live-model accuracy. Re-record or exercise the integrated journey after the final code changes. Cost, latency, interpretation quality and comparative usability require separately authorized live-model/user evaluation.

## Jobs service

See the [Jobs test guide](../services/jobs-service/tests/README.md). Tests use synthetic listings on `mongomock`, plus disposable real MongoDB when `MONGODB_TEST_URI` is set. Contract tests compare the complete generated OpenAPI document. No test calls a live job provider. `compose.test.yaml` disables provider access via the synthetic-test flag. Live-search tests inject changing provider responses and verify that no catalogue writes occur.

## Development events and applications

Run `npm run test:e2e --workspace apps/frontend -- tests/e2e/community-events.spec.ts tests/e2e/external-events.spec.ts tests/e2e/jobs.spec.ts` for the combined fixture journeys. The [development switches](setup.md#development-events-and-applications) control the real services. Socials and Jobs tests need a disposable MongoDB for concurrent registration, bookmark expiry, account deletion and duplicate protection.

For a gateway check, use a disposable development stack, a local inbox and two verified synthetic accounts with completed onboarding. Configure the internal notification token to exercise the bell.

1. In **Events**, check both provider statuses and save a listing. Reload and verify the bookmark appears only for its owner. Opening the organiser link should leave Going and Calendar unchanged.
2. Create a private online draft, confirm the other member cannot read it, and publish with one place. Check that only the organiser sees the roster. Register on the second account and check the link, both calendars and both notifications. Withdraw, register again and cancel the event. The meeting link and Calendar entries should disappear. Open a shared link in a signed-out session and sign in. The member should return to the event without being registered.
3. Follow the [local receiver walkthrough](../services/jobs-service/APPLICATIONS.md#try-the-local-receiver) with a sample CV. Check the accepted, declined and uncertain outcomes, including reloads and blocked retries. Never send an application to a real employer as a test.
4. Leave an event notice unread. [Disable hosting](setup.md#development-events-and-applications) and reload the workspace. The event page should return 404. The bell and unread count should omit the notice. Restore hosting and check the same unread notice opens the event.

## Network

Socials tests use standalone MongoDB via `MONGODB_TEST_URI` for plan and role checks, private profiles, publication, photo validation, bookmarks, goal matching, connections, messages, reviewer permissions, weekly availability, concurrent booking and interruption recovery. The [networking browser tests](../apps/frontend/tests/e2e/chats-socials.spec.ts) cover these flows with synthetic API responses, including delayed replies, mobile navigation, Pip links and confirmed chats in Roadmap. The [side chat tests](../apps/frontend/tests/e2e/side-chat-reflow.spec.ts) check the shared Premium dialog and docked layout.

For a local end-to-end check, use separate synthetic Free, Premium and reviewer accounts, a disposable mail inbox for verification codes and an isolated database. Set `SOCIALS_REVIEWER_EMAILS` to the reviewer's verified login email. Publish a Free member's profile and check that a Premium viewer with a matching goal can connect. Confirm the recipient can reply and hiding the profile removes it from discovery and bookmarks. Have a reviewer return an expert application for revision and approve the resubmission. Check the host’s listing and inbox, book a weekly slot, then reopen a saved Pip recommendation and follow its profile and message links.

For a dev stack, `infrastructure/testing/seed-network.py` seeds sample experts and published members with past employers. Run it with `dc exec -T socials-service python - [--goal-role ROLE] [--goal-company COMPANY] < infrastructure/testing/seed-network.py`. Members appear only when an experience matches your goal, so pass the goal flags to add a match. Send a request, then run it with `--respond` to accept pending requests and receive replies, or `--remove` to delete the seeded records.

## Notifications

Notification tests cover token-guarded service writes, link and field validation, session requirements, deduplication, owner scoping, read and clear actions, the 200-notification cap and account deletion. They run on `mongomock` by default and on a disposable MongoDB when `MONGODB_TEST_URI` is set.

## Assessment and Roadmap adviser

Run each service separately because they use independent `app` namespaces. With pinned dependencies installed, repository tests can use:

```sh
cd services/assessment-service
PYTHONPATH=../../packages/elo-shared:. python -m pytest
```

Repeat in `services/roadmap-service`, then run its static analysis with `python -m pip install -e '.[lint]'`, `python -m ruff check app` and `python -m vulture`. Every other service runs `python -m vulture` from its folder with `vulture==2.16`. Shared runtime MongoDB race/recovery tests live under `packages/elo-shared/tests` and require an explicit disposable `MONGODB_TEST_URI`; they create/drop only uniquely named `elo_planning_test_*` databases. Never point these tests at application databases. Existing service tests also need the shared package installed or on `PYTHONPATH`. Career tests need a populated local `TIKTOKEN_CACHE_DIR` so synthetic provider checks never download encodings.

Check shared aliases, exact limitation/evidence references, complete requirement
coverage, AND/OR rules, explicit partial research, source-change races, owner
isolation, pending-operation restart recovery and idempotent lost-response retry.
Frontend checks should include input gates, next-message preservation,
partial-analysis choice, old-account response isolation and exact retry identities.

[Planner API tests](../services/roadmap-service/tests/test_planner_flow.py) use a
scripted model and controlled clock to check settings collected through chat,
automatic activation, week revisions, stale writes, owner isolation and session
completion. [Outline tests](../services/roadmap-service/tests/test_outline.py)
check dependencies, milestone capacity and versioned edits that preserve work.
For model transport checks, send chat and plan requests through the real client
and OpenAI SDK with a mock transport. For runway arithmetic and plan validation,
exercise a partial first week, one-off and recurring blackouts and time slots,
preferred and backup blocks, insufficient runway with a bounded retry and a
schedule change after a completed session. For legacy previews, check acceptance
and rejection of stale revisions.

[First-week consent tests](../apps/frontend/src/features/roadmap/first-week-consent.test.tsx)
check the explicit token choice, a depleted balance and a changed planning window.
[Roadmap browser tests](../apps/frontend/tests/e2e/roadmap.spec.ts) exercise Pip,
planner settings, task completion across reloads and desktop/mobile layout with
synthetic HTTP fixtures. The creation journey activates the plan immediately and
checks that no review screen appears.

Generated OpenAPI and result schemas must match the owning service models. Tests establish transport/domain behaviour, not the accuracy or usefulness of a live adviser. Use labelled representative CV/goal cases and separately authorised provider evaluation before making semantic-quality claims. Tests that read environment files must not run when the task prohibits that access.

`infrastructure/testing/planner-smoke.py` starts the real Assessment and Roadmap HTTP applications with synthetic source APIs and model adapters against uniquely named disposable MongoDB databases. It checks Evaluation with partial research, closing plans, weekly briefs, automatic first-week planning, generation replay, session completion, restart persistence and owner isolation, then removes its processes and databases. It requires the service dependencies and an explicit disposable `MONGODB_TEST_URI`.

Assessment's `evaluate.py` is a separate paid-provider opt-in (`RUN_LIVE_ASSESSMENT_EVAL=1` plus an explicitly configured service key). It reports observed versus labelled outcomes for synthetic fixtures under `tests/fixtures/labelled-comparisons.json`; it does not read environment files. The small diagnostic set is not a representative accuracy benchmark. It has not been run as part of synthetic verification.

Compact progress polling is checked separately from full workspace reads. Provider cooldowns persist across retries; a new message key cannot bypass the saved delay. Reconciled task editors retain their original definition and apply only changed fields after reload, preserving concurrent edits to other fields while rejecting same-field conflicts.

## Career extraction journey

The isolated fixture browser runner and its prerequisites are documented
in [Career tests](../services/career-service/tests/README.md#reproduce-the-complete-career-extraction-journey).
It never loads private environment files. A finite synthetic model and controlled
public retrieval are used, so the run does not establish live-model or live-search quality.
Each run retains a uniquely named JSON attempt report and browser artifacts;
`--repeat 3` records three fixed attempts without discarding failures.

Chat display browser tests distinguish safe terminal failure explanations from raw
provider diagnostics: invalid answers show an actionable Retry alert while private
provider text stays hidden. Synthetic research sources include their required
platform metadata so response validation succeeds before scroll/citation checks.

Career summary recovery checks additionally constrain output references to the current
request's saved-fact catalogue. After bounded invalid-summary repairs, a formatted
saved-evidence fallback retains approved citations, coverage, scope/confidence and
missing information while discarding rejected model prose. Stale-goal, provider-auth
and quota errors do not become successful fallbacks. These checks use synthetic
providers and establish recovery behaviour, not live-model answer quality.

Shared model transport coverage runs in the Assessment CI job alongside API contract
checks. Synthetic OpenAI SDK tests cover sync/async request shapes, host-scoped
options, credential isolation, bounded/closed streams, compressed rejections, no
redirects and disabled SDK retries. Provider or model accuracy is not inferred from
these mocked responses.

## Skills Profile verification

The summary-first page has component tests and a synthetic browser journey covering
automatic upload-to-review entry, processing gates, mobile layout, preserved drafts,
save and resume after reload, and the separate classified-results route. Profile
tests run structured draft/publication, declaration preservation,
idempotent acknowledgement recovery and account CAS races against both memory and
an explicitly supplied disposable MongoDB. CV tests cover target-independent basic
review, manual field order, source/version changes, semantic positive/negative
verdicts and safe legacy-conversation upgrades. Semantic tests use synthetic provider
responses; no live-provider quality or job-fit accuracy is inferred.

Shared response-envelope regressions cover error-only HTTP 200 and errors alongside
partial/completed content. CV keeps errors safe in saved operations and clears them
after an explicit successful retry. Career, Assessment and Roadmap reject these
provider failures without treating them as schema corrections. Existing per-service
transfer limits and transport timeouts remain in force. Tests use synthetic errors;
a live saved-CV retry is separate evidence of the configured provider workflow.

### Current browser journey boundaries

CV helpers wait for the Skills Profile's initial reads (`aria-busy=false`) before
choosing upload/library controls. Extracted results is a separate read-only page. First upload has no saved
library yet. The newest ready upload is activated automatically; full-stack tests
verify the active source through both the UI and service API. Manual changes and
retry/ownership assertions remain separate checks.

Career confirmation disappears after the exact version is confirmed; tests verify
that state alongside the confirmed-context API. Processing shows the progress
screen before opening chat. Manual intake persists its question in the transcript,
without inventing a CV-owned active question. Chat layout checks retain the 70%
transcript-height requirement, composer visibility, mobile overflow checks and
reduced-motion behavior.
