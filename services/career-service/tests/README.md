# Career tests

From this service's virtual environment, run
`python -m pip install -e ../../packages/elo-shared -e '.[test]'` followed by
`python -m pytest`. Both Profile and Career use an `app` package, so run each
service's tests independently.

The shared test harness clears inherited application database, provider and tracing
settings before collection and before each test. `MONGODB_TEST_URI` remains an
explicit disposable-database opt-in; tests can inject mocks and synthetic settings
after setup. Default HTTPX/Requests transports and the preview socket connector
are blocked. Supply an already populated `TIKTOKEN_CACHE_DIR` when using a cached
runtime; tests do not download tokenizer assets or opt into live provider calls.
Use only the public `infrastructure/docker/.env.example` for the Docker template
test. Never load or inspect private environment files.

## Verification scenarios

The named files below cover specific cases. Use the additional scenarios as a
checklist when changing the corresponding workflow.

`test_discovery.py` checks unclear interests, direction selection, replay and
restoring the transcript with disposable MongoDB. `test_content_safety.py` checks
refusals, version changes and their effect on research.

For isolated Discovery checks, run the conversation graph with an in-memory
checkpoint and synthetic model decisions. Check greetings, usage help and career
questions before readiness, partial-answer follow-ups, premature research, scope
preservation, unrelated-request redirects and idempotent retries. This setup needs
no MongoDB or live model. Scope-classifier quality still needs live-provider evaluation.
Check whole prior replies (including saved research replies
over 4,000 characters), references to the previous question, saved preferences,
duplicate follow-up suppression and continued greetings. With the real adapter, verify
the 8,192-token history allowance under 16k/64k context settings, oldest-exchange
eviction, and preservation of current input and structured context.
Check that exact greetings and basic usage help work without model inference, including
when the model would fail. Mixed greeting/task messages still reach scope detection.
Exercise the real model adapter on career questions with mock HTTP transport.
Failed sections get at most one correction, valid replies reach the transcript and
unrecoverable dependent content uses a safe partial-result message. Reject malformed
output after normalising a single enclosing JSON code fence.

Check all six constrained Discovery stages, targeted repair schemas, preservation of valid sibling items,
memory/understanding updates, unsupported citations and safe action dependencies.
Generic JSON-only compatible endpoints are rejected instead of silently dropping
constraints. Mock tests verify transport and recovery; they do not prove enforcement
by a live inference server or the semantic quality of generated guidance.

Use synthetic text/files, fake Profile responses and mocked website
transport/DNS. Check PDF/DOCX/TXT parsing in real child processes,
authentication, no-store responses, file cleanup, limits, invalid files, safe XML,
public-address checks, TLS host verification, bounded gzip/deflate decoding, the
absence of robots.txt reads, site-named aggregator blocks, redirects and fallbacks.
`test_ai_adapter.py` covers structured outputs, provenance, limits,
provider failures, cancellation and stale input. No real credentials or
external website calls are required. For JDs, check paraphrased support, structured
job metadata, labelled inferred skills, conversation context without raw sources,
and approval boundaries for proposed changes. Set `MONGODB_TEST_URI` to disposable MongoDB
to exercise the repositories. Each fixture creates and drops a randomly named
database, including `elo_analysis_test_*` for `test_analysis_mongodb.py` and
`elo_workspace_test_*` for `test_workspace.py`.

Frontend component/browser coverage lives under `apps/frontend`. The full-stack
`tests/integration/career-goal.spec.ts` uses real Profile authentication and TXT parsing. Test accounts
receive OTPs in a dedicated Gmail inbox. It also verifies internal URLs are rejected and previews
are absent from browser storage and lost after reload.

For J02–J04, check
structured-only storage, owner isolation, source hashes, no-op/reset/correction
behaviour, mixed AND/OR groups, duration ranges, mapping, reclassification,
confirmation claims and lost-response retries. `test_workspace.py` verifies that
refinements update one goal in place, record each change and reject stale edits.
Use an in-memory repository for isolated checks and disposable MongoDB for the real repository.

`test_ai_adapter.py` checks focused Q&A prompts and schemas, reference-based
edit proposals, stale inputs, provider cooldowns and content-free retry logs.
Also check backend-owned metadata, explanation-only requests and provenance.
Use synthetic HTTP transport. These checks do not measure live token savings.

For JD generation failures, simulate invalid provider JSON followed by a timeout,
bounded output, insufficient follow-up time and specific API errors. Check that
reasoning, cache and finish-reason metrics contain no private content.
`test_ai_adapter.py` checks correction limits, safe error fields and timeouts.

For OpenAI web search transport, check cited evidence, public query scope, provider
errors and rate-limit delays. For historical reports, verify that source citations
and summary attribution survive a read from MongoDB.

Check prompt/schema size estimates, repeated concurrent model requests beyond
8,000 input tokens without local minute quotas or output reduction, provider HTTP
429 handling and distinct context-versus-provider-limit messages. In the frontend,
check countdowns, retained drafts and retry readiness.

Check attributed AI claims, forged references, original excerpt separation and
summary-rich input budgets. `test_analysis_mongodb.py` checks idempotent storage
and rejection of forged research.

For research, also check independent provider 429s, late interview passages,
full assessment excerpts, stopping on provider timeouts, no-progress limits,
partial cache reuse and
preserving assessed evidence after later retrieval timeouts. Workflow/cache checks
require disposable MongoDB; all provider responses use synthetic fixtures.

`test_opportunity.py` runs Opportunity Intelligence through the real search client with a mock
transport and disposable MongoDB. It counts requests for a full run, a single-category
refresh, retry and cache reuse. For storage-free checks, feed synthetic provider lines
to `parse_answer` in `app/ai/opportunity_contracts.py` and check the prompt, parser,
findings and skill levels.

## Saved CV and canonical confirmation compatibility

For CV client and contract changes, check the public saved-CV API plus legacy read shapes, UUID/ObjectId reference roundtrips, sparse owner metadata, exact detail identity, provenance, fractional duration and unknown proficiency. Arrays above 200 entries remain valid within the existing 512 KiB admission bound. Declared and chunked oversized HTTP responses fail before unbounded JSON decoding, with no truncation. Check the public CV and internal Career projection schemas separately.

`test_cv_confirmation.py` exercises explicit acknowledgement, version/selection/projection races, owner isolation, receipt-key reuse and lost-response replay. Editing or replacing the goal invalidates its CV context without deleting saved CV facts. Mixed legacy UUID target/canonical ObjectId history and the legacy unique index require compatibility checks without destructive migration. Use an injected test adapter for legacy target checks. Such checks do not establish that production has a parallel active target flow.

Use only synthetic settings and disposable databases. Local functional checks against MongoDB 7 do not establish MongoDB 8 compatibility. Use a compatible runner for MongoDB 8.2 and report current counts and evidence in the handoff.

For security regressions, check bounded operation/alias retention, fresh polling errors,
current-context quota retries, real review edits during research acquisition and
link-publication races. Verify that CV lists follow cursors while preserving a
single 512 KiB intake budget and reject malformed/repeated continuation pages.

For Discovery reliability, check the separate
search source limits, later relevant sources, index/template exclusion, checked
relevance references, employer diversity, adaptive truncation splits, compact single-source
retry, partial results and quota/restart reuse. Provider-budget tests use synthetic
HTTP transport; workflow recovery checks use disposable MongoDB. No live provider
credentials or account configuration are loaded.

Also check faithful paraphrases, backend-owned employer
metadata, one replacement search on invalid/irrelevant evidence, preserved accepted
results, and quota-safe resumption without resetting the replacement budget.

Discovery retains usable original sources when the one replacement query returns
mixed, irrelevant, invalid, duplicate, empty or unavailable evidence. Verify
unchanged source provenance, no repeated assessments/extractions of accepted
sources, and failure only when evidence recovery leaves no usable listings.

For Discovery readiness, check every required understanding field, explicit blanket
unsure answers, evidence grounding, material ambiguity, compatibility-endpoint bypass
prevention, checkpoint replay and invalidation of obsolete direction context.

For bundled clarifications, check six ordered topics, omission of answered topics,
keep-it-broad role scope, removed industry/breadth dictionaries, legacy chat reads,
other-interest personalisation without unrelated searches, and display-only introductions.

`test_environment_contract.py` verifies the canonical Career credentials, blank
overrides, ignored legacy alias, OpenRouter key fallback and service-scoped Compose
injection and coverage of all active Compose inputs in the public `.env.example`. No private env file
is read; provider and configuration tests use synthetic keys.

For URL imports, check the five-second network cap, one timeout retry,
shared import deadline, redirect retry limits, safe error distinctions and separate
URL/document worker limits using mocked public sources; no live website is required.

For public job APIs, verify Roblox, standard Greenhouse, global/EU Lever and
MyCareersFuture adapters, board/job identity, complete requirements sections,
employer-hidden MyCareersFuture fields, source/API provenance, spoofed origins,
invalid responses and the ordinary HTML flow for other hosts.
For the browser fallback, check JavaScript eligibility, HTTP/challenge errors, renderer
handoff/deadlines, secret-free process launch, process-group cleanup, pinned resource
acquisition, private-address and blocked-job-site rejection and download/request caps.
Use synthetic sources and a mocked renderer for these checks. In the frontend,
verify that paste/upload fallbacks preserve existing drafts and show site-specific
guidance for blocked job sites.

For an explicit real-browser smoke check (synthetic HTML/JS, no external requests),
run `python tests/browser_preview_smoke.py` with Playwright Chromium installed. It
also checks the real renderer worker's resource limits and output. In Docker, use
the Career image with the documented seccomp/tmp/PID settings and `--network none`,
mounting this one test file read-only if it is not included in the image.

For research chat routing, check automatic follow-up retrieval when saved
facts are insufficient and questions that must never search. These tests do not call live paid APIs.

In the running application, `jd_scope.JobIdentity.check` raises `career_scope`
when the classifier returns false or an explicit assistant-task/override guard rejects the input. A genuine internship advert with qualifications
is in scope even if it lacks a separate title heading or detailed responsibilities.
Use a backend debugger at `AIAdapter._complete` to inspect `payload` before sending
and `_content` to inspect `raw` on receipt. Existing `ai_usage` logs show stage,
attempts, counters and finish reason without logging source text or the model's
classification. Do not enable full-payload production logging to diagnose a public example.

For JD request budgets, check full-length JDs under JSON Object and native/strict
JSON Schema modes, repair overhead, exact full-prompt context boundaries, retained
explicit global ceilings and dense Unicode context rejection without source truncation.
The budget checks use synthetic inputs and never invoke a real model or load `.env`.

For older reports that use model summaries, verify native summary decoding, the required blocks/nested
reference shape, unchanged JSON Object mode, full-prompt token admission and
real-adapter summary rendering with synthetic HTTP responses. Wrong output shapes,
unknown citations and missing research references remain rejected.

For job identification, check schema-constrained output, JSON Object
compatibility, successful identity extraction and continued rejection of wrong fields,
forged evidence, unrelated input and truncated completions. Field-level `provenance`
violations never print source/model values: `missing_source_evidence` means no
supporting quote; `quote_not_in_source` identifies a non-verbatim evidence entry;
`identity_not_in_source` identifies an inferred or rewritten role/company/location/
seniority; `invalid_public_identity` rejects contact/link-like public metadata.
The same metadata reaches the application's bounded automatic correction prompts.

For JD extraction, check complete native-schema decoding,
nested additional-property restrictions, JSON Object compatibility, and continued
rejection of flattened output, invalid priorities and unsupported provenance.
Synthetic adapter tests do not establish faithful or complete extraction by a live model.

## Reproduce the complete Career extraction journey

Install Docker Desktop, Node.js dependencies, and Playwright Chromium. Export the
[Gmail test account credentials](../../../docs/testing.md#real-mongodb-and-full-stack-checks).
Run the command from the repository root.

```sh
python infrastructure/testing/run-career-flow.py
```

This builds an isolated Compose project, runs the Career boundary browser suites,
then exercises real email verification/onboarding, TXT import, JD extraction, automatic
goal saving, research completion, grounded Q&A, a versioned location edit and reload.
It also verifies that invalid model output cannot replace a saved goal. The model is
a finite synthetic fixture reached through the real OpenAI SDK HTTP boundary.
Retrieval is an explicit empty synthetic source, so this verifies missing-evidence
handling, not live search or citation quality. Existing synthetic tests cover sourced
findings, citations, provider failures, ownership and concurrent mutations.

The runner uses `--env-file /dev/null` and removes its disposable stack and volumes
after the run. `--keep` retains that project for diagnosis. `--no-build` reuses
verification images. Use `--port` to change the gateway port from `8093`.
Use `--skip-boundary` to rerun the full-stack journey on its own.

The boundary browser suite writes traces and screenshots under `apps/frontend/test-results/`.
Journey artifacts use a unique project directory so subsequent runs cannot erase
earlier failures. Each run also writes
`apps/frontend/test-results/career-flow/reports/<project>.json`, with every attempt's
result, elapsed time, model usage, corrections and terminal diagnostic codes.
Use `--repeat 3` for three fixed attempts; all attempts run and any failure
keeps the command unsuccessful. Counts are per attempt, not retry-until-success.
Extraction errors fail the browser journey immediately instead of waiting for the
success control's three-minute timeout. When testing the runner, verify failure
retention, isolated settings and cleanup without launching Docker or any model.

The opt-in integration spec is `career-extraction-flow.spec.ts`. Default integration
runs skip it because its labelled fixture and empty research require the dedicated
test application; normal production endpoints never mount the synthetic model route.

For the OpenAI SDK, check model/endpoint/token-parameter changes, default native schemas
for downstream stages, response/body limits, malformed envelopes, compressed errors,
HTTP-client ownership and a browser fixture validated against the backend response
model. In the frontend, check nested response shape failures and completed operation
validation. The existing provider tests retain bounded retries and safe diagnostics.

A fixture journey must not be reported as a successful live extraction journey.

Check 60-second operation lease renewal and the single negative scope recheck for employer adverts with clear sections. In frontend chat, check ordered queued
turns, initial extraction, research failures, current versions/history after edits,
and failed-turn receipt reuse while preserving newer drafts. All use synthetic
providers; these tests do not establish live model classification/research quality.

For unanswered questions, check up to three distinct searches,
public keyword summarisation without exporting raw chat/contact details, third-query
success, irrelevant/empty evidence, citation-gated append, invalid-answer handling
and stale-goal rejection. With saved facts available, verify reuse, JSON/evidence
reads, immutable/concurrent merges and owner isolation (MongoDB cases require an
explicit disposable test database). Providers use synthetic responses.

Verify that pending goal-edit clarification answers
reach validated editing before either question router, including location/salary
shortcuts, while unrelated task execution is refused. With disposable MongoDB,
check multi-turn clarification, version, provenance and idempotent replay.
`test_workspace.py` covers stale review edits and replay after a lost response.

For HTTP 200 responses containing provider errors, check top-level and selected-choice failures,
authentication/configuration/quota/outage mapping, private-prose exclusion and
no output-correction or immediate provider retries. The actual HTTP status remains
200 in diagnostics; the embedded provider code is not relabelled as transport status.
