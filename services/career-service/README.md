# Career service

Career owns transient job inputs, the account's canonical goal and guided chat, conversational discovery and cited public research. JD intake and discovery share the same structured goal persistence path. Configured model/search access is required for live interpretation and research; previews make no model calls. Synthetic tests do not establish live quality or provider cost.

Each account has one career goal, saved without expiry and edited in place; replacing the target keeps the same goal document and records the change in its `changes` log (see [the specification](SPECIFICATION.md#one-goal-per-account)). Free accounts can set one new target per Singapore calendar month: any JD upload, a different discovery direction or a change of role, company, field, seniority, employment type or target type counts. They can refine and research their existing goal between resets. Deleting the current goal leaves that month's allowance used. Admission returns HTTP 429 with `career_monthly_allowance` when the allowance is used. Premium accounts can replace their goal at any time.

Saving a new target by any path (JD intake, direction, discovery research) deletes every other discovery chat saved before it, with its LangGraph checkpoints, for every plan. The discovery that produced the goal stays. Its activation writes `discovery_cleanup` with the goal; the deletion runs right after and again on replay, and the discovery sweeper cancels research whose chat is gone. A deleted chat returns 404, and the discovery page falls back to the new-chat entry.

Research also writes what the job expects of each goal skill (a concise depth of understanding and two named examples), then sorts it into a tier (core, supporting or peripheral) from that expectation, in the same request as the findings, keeping its finding references. A finished run saves each expectation on the goal skill as `expectation` without changing the goal version; it sets the depth the roadmap aims for. Career then weighs each skill's required competence on the shared 1–10 scale (understanding of the subject: 1–3 basic, 4–6 moderate, 7–8 good, 9–10 expert); the employer's required proficiency is a floor. For a specific job the job description's duties decide each skill's tier, and the research tier fills in only where they gave none; career exploration takes the higher of the two. The tier also sets the skill's share of its display group. A skill with no tier from either counts as supporting.

## Model and search providers

Career uses the OpenAI Python SDK over HTTPS. Public research calls OpenAI's
Responses API directly with its native `web_search` tool (GPT-6 Luna by default).
Saved research keeps its original citations and distinguishes source excerpts
from attributed summaries.
Follow-up questions automatically retrieve public evidence when saved facts are
missing or the answering model returns `not_found`, with up to three distinct scoped searches
per unanswered turn and reuse during answer repairs. Ambiguous/off-topic/edit requests do not
search. See [exact model and search settings](../../docs/setup.md#career-model-and-search-configuration).
Synthetic tests do not establish live model quality or verify deployment.
Model calls run concurrently. Decisions uses its own request timeout.

## Input safety

Career checks Pip messages and task continuations, Discovery and workspace messages, JD text,
manual goal fields and exploration answers for explicit or adult content and requests for legal
advice. Legal careers and technical topics remain in scope. Pip batches both checks with its
routing questions. Other inputs use the same Decisions endpoint with just the two safety
questions. A provider refusal blocks the turn. If Decisions is unconfigured, unavailable or
returns invalid safety answers, Career uses the narrower shared local checks.

Blocked chats get a fixed reply without calling the answering model, starting research or
running actions. Pip and Discovery keep the pair visible in the owner's transcript and exclude
it from future model input. A new blocked Pip chat gets a neutral title. Blocked JD submissions,
manual edits and exploration answers return HTTP 422 without changing the goal or draft.

## JD inputs — J01 / J06 / J07

Pasted text stays in browser memory until explicitly submitted for extraction. `POST /api/v1/career/imports/url` and `/imports/document` return bounded temporary previews. JD documents have a 2 MiB file limit. `/explorations/cv/document` supplies optional temporary CV context. Originals are not retained; raw JD text is kept only while its background extraction is unfinished. URL/document safeguards are detailed in [SPECIFICATION.md](SPECIFICATION.md).

JD inputs are capped at 8,000 characters. Temporary CV files are capped at 2 MiB. The optional `AI_CONTEXT_TOKENS` setting lets Career check the full prompt before sending it. The provider controls generation output limits.

## Canonical goal and chat — J02–J05 / J09

- `GET /api/v1/career/workspace` returns one owner-scoped saved workspace, with `current.skill_groups` mapping each goal skill to its display category. Goal skills include priority-based importance points and relative sub-skill weights for display before Evaluation. Both the workspace and its lightweight `/workspace/progress` response include setup tasks and, once research has finished, `unretrieved`: the research fields with no validated finding, grouped by category, for the frontend's "pip was unable to retrieve" notice.
- `POST /api/v1/career/workspace/jd` starts or reconnects to versioned JD intake. A validated identity precedes full extraction. Successful extraction saves the goal, then research starts. During replacement, reload the workspace if a workspace or progress read returns HTTP 409. Combined chat output waits for extraction and research to complete.
- `POST /api/v1/career/workspace/summary` presents the saved goal and finished revision-linked research, including partial reports with explicit limitations. It formats current Opportunity Intelligence reports directly from saved findings. Older reports can still use the AI overview. The endpoint supports owner-scoped background operations and snapshot retries.
- `POST /api/v1/career/workspace/retry` resumes failed categories in the same research run (the UI offers it only when all research failed). Saved goal data and completed categories are reused.
- `POST /api/v1/career/workspace/messages` asks scoped questions or refines the current goal. Ambiguous edits retain a private pending question; valid edits save with owner/version checks and retry receipts. While an edit is pending, clarification answers take precedence over direct public-question shortcuts; unrelated task execution remains refused. With `mode=refine`, questions are answered first (edit requests fall through to the guided edit flow) and general career questions, including exploring new career paths, are allowed via the `career_guidance` route: unverified general guidance with no citations, never saved to the goal. `mode=question` stays limited to the saved goal.
- `GET /api/v1/career/goals/current` returns the current goal and its version, plus `goal_allowance` for Free accounts (`monthly_limit`, `used` this Singapore calendar month, `resets_at`; deleting a goal does not restore it) or null for Premium.
- `DELETE /api/v1/career/goals/current` requires the current goal ID, the expected selection version, and an idempotency key. It removes the current goal and its chat from the workspace. Earlier snapshots remain available to their owning services.

The setup checklist tracks saved goal inputs, skills, role research and summary preparation. The async JD and summary operations expose the checklist while their work runs. A response refinement keeps the task running with a detail message. Provider cooldowns keep the active task running.

Once research completes, chat loads the saved report and presents an overview with links to the Interview preparation and About the role tabs. If some categories fail, the run finishes with the rest and `unretrieved` lists what was left out; the checklist offers a retry only when every category failed. Saved goal cards and available research findings remain accessible on their own pages. The summary endpoint also supports partial reports and can format a failure digest for a saved report.

Inference uses the OpenAI Python SDK with Pydantic-derived JSON schemas.
Schema compaction preserves field descriptions, including exact date wording and
source-evidence instructions, while removing generated titles and defaults.
The default is `json_schema_strict` for every stage,
including routing, research planning, questions and edits. SDK retries are disabled;
model and search loops run at most two rounds, with no time limit; response-size limits remain in force.

Current Opportunity Intelligence reports use the saved goal and cited findings directly.
For older reports, asynchronous model summaries allow one correction for invalid output.
Native schema modes constrain the complete nested job/skill/condition extraction response.
Backend validation remains mandatory. Model summaries use the `blocks` structure
with the complete schema supplied natively or, in JSON Object mode, in their prompt;
the configured input window includes the prompt, schema, and safety margin. JSON Object mode remains supported without assuming native schema
support. The model returns plain-text blocks with backend-assigned fact references; Python
escapes model text and attaches only saved source links beside each point. Unknown fact
references fail validation. Each summary request restricts reference strings to the exact saved-fact catalogue in its decoding schema. If the overview remains invalid after correction, or exceeds its context allowance, Python formats the saved goal and cited findings with explicit coverage limits. Rejected model prose is discarded; the fallback does not run more research or change its status. Follow-up answers resolve inline fact references to saved
links beside their claims; unapproved URLs fail validation.
Follow-up answers can cite every supplied fact, including lists exceeding four
references; each reference must still resolve to the retrieved snapshot.
Rejected model text is not retained. Failed AI operation responses include
`operation_id` and fixed issue codes under `diagnostic.violations`; the ID also
appears in the initial 202 response, polling URL and content-free failure logs.
Operations are owner-scoped and stored in `career_operations` for at most 24 hours,
so results and failures survive a restart. The submitted input is kept only while an
operation is unfinished; polling an interrupted operation restarts it. Limits are 128
running jobs per process, 16 retained per owner and 32 reconnect aliases per job.
For asynchronous JD requests the operation temporarily holds the input during
safety screening. A refusal clears the input without claiming workspace state.
Account erasure cancels local jobs and guards new workspace and operation writes
for 24 hours using an expiring account digest.
Capacity evicts the owner's oldest terminal job; excess admission returns 429.
Failed polling reconstructs a fresh error from safe data, without retained tracebacks. See
[analysis contracts](ANALYSIS_CONTRACTS.md) for recovery and diagnostic details.

## Explicit CV clarification context — C-series integration

- `GET /api/v1/career/goals/current/cv-confirmation` reports the exact current goal, goal version and selection version, whether that revision is confirmed, its context and an actionable reason when unavailable.
- `POST /api/v1/career/goals/current/cv-confirmation` acknowledges those exact versions with a UUID mutation key. It does not create another goal, advance selection or imply assessment.
- `GET /api/v1/career/goals/current/confirmed-context` returns the current valid confirmed projection or null. `/goals/{goal_id}/confirmed-context?expected_version=...` validates a pinned current revision for CV consumers.

Career automatic saving does not silently confirm a goal for CV review. `career_state.cv_confirmation` records goal ID/version, selection version, projection hash and confirmation time; edits/replacements invalidate it. Bounded receipts make lost-response retries exact. Up to 200 skills and 100 complete requirements retain source/category/origin and alternative-group metadata. Generic eligibility/location requirements remain unresolved context, without invented CV facts.

## Saved CV context — J08 / J09

`GET /api/v1/career/context` lists available CV context; `/context/assessment` checks whether owned saved CV skill input is available. This does not compute mastery, skill gaps or readiness. Reads forward the owner's revocable session to CV and verify detail identity/owner. The adapter accepts the saved `{cvs, selection}` API and legacy read responses, preserving UUID/ObjectId references, unknown proficiency, attribution, guidance and evidence. Continuation cursors retain older CV choices within one bounded 512 KiB list budget.

Career's CV transport/projection intake is bounded at **512 KiB**, separately from CV's larger storage limit. Oversized input returns an actionable error and is never truncated. Internal projection schema is [career-cv-snapshot.schema.json](../../contracts/api/models/career-cv-snapshot.schema.json); the public CV response remains [cv.schema.json](../../contracts/api/models/cv.schema.json). Original `skill:*` source identities are not automatically equivalent to Career's dotted registry: future analysis must resolve mapping explicitly.

## Discovery and public research — J08 / J10 / J12 / J13

`/api/v1/career/discoveries` provides conversational direction setting without requiring a CV, in one chat per account. Once six topics (including where to work) are covered, it suggests exactly three directions; the user chooses one or asks for three more, and only then does research run. Each chosen place is searched separately and pooled. The result saves automatically into the account's one goal, replacing its target. Start over deletes the chat and the current goal. See [CAREER_DISCOVERY.md](CAREER_DISCOVERY.md) for exact routes and models.

`GET` / `POST /api/v1/career/goals/{id}/opportunity-research` read/start/reuse/refresh owner-linked public research, with independently saved category outcomes. Interviews, internship experience, career progression/conversion salary, historical conversion rates and culture retain citations, uncertainty and missing fields. Progress is compact and evidence loads on demand. See [OPPORTUNITY_INTELLIGENCE.md](OPPORTUNITY_INTELLIGENCE.md) and [ANALYSIS_CONTRACTS.md](ANALYSIS_CONTRACTS.md) for per-category research requests, models and version/quota recovery.

Private research links and retry receipts bind the goal revision and public context. Default reads exclude older links after an edit; explicit historical IDs remain readable. Legacy unversioned links need refresh after the first goal revision. Chat and summary quota waits recheck the current workspace at least every five seconds before any further model call.

Saved-goal Q&A uses backend topic routing and allowlisted projected facts. Explicit further-research requests may start scoped public retrieval. Private CV evidence and personal chat are excluded from shared research. Unknown information stays unknown; no assessment computation or roadmap is generated.

## Pip helper

Discovery records use the session ID as their subject. Restart and replacement remove the old session's
Pip chat. Older unbound Discovery records are hidden and cleared on restart. CV reviews use the CV ID,
while manual experience chats have no CV subject. Career checks linked sources when saving and reading
chats, and hides CV reviews if CV cannot confirm availability. The private owner-authenticated
`DELETE /internal/v1/career/pip/cv/{cv_id}` removes that review and its saved reply data. Repeating
the cleanup returns 204 even if no review remains.

The browser sends a fresh UUID `turn_id` with each message, reusing it with the same message, chat and
page details on retry. Career claims that turn for the owner before routing and keeps a private receipt
for 24 hours. A repeat can finish saving the transcript without running actions again. Conflicting
details or an action whose result is still unknown return 409. Deleting the chat clears the saved
response. Older clients that omit the ID can recover a failed transcript save by resending the same
request, but need an ID to distinguish retries after a successful save from a new message.

- `POST /api/v1/career/pip/route` — Answers one trimmed `message` (1–1,000 characters) from the workspace Pip chat, with an optional `chat_id`, the browser `path` and the IANA `time_zone` (default `Asia/Singapore`). Returns a `reply`, the saved `chat` summary, `actions` (outcomes of anything Pip carried out, `[]` otherwise), an optional `destination` (`kind` `chat` or `page`, `target`, `href`, `label`) that the client opens only when the user chooses it, and an optional `offer` (`text` and an `action` with `label`, `destination` and optional `handoff` message). `href` and `label` always come from the server (`app/schemas/pip.py` and `app/domain/pip_pages.py`), never from the model. No Free-plan allowance is used.
  - **Network** uses fixed buttons to navigate to matching experts, saved profiles, connections, messages, coffee chats, applications and the expert inbox. After the safety check, networking shortcuts and page guides skip the routing model. Pip opens the Premium dialog for locked discovery. Anyone can apply on their existing plan. The browser checks the signed-in member’s current Socials data for a live recommendation or host status. Career saves the general destination. It receives no directory, conversation or booking data from Socials. Networking destinations cannot trigger job or study actions.
  - **Page guide:** when `path` matches a known page and the message asks what that page does, the reply is that page's fixed guide, `destination` is null and `offer` is the next task chosen from live facts. Outside the fixed networking shortcuts, requested actions take priority over the guide so the routing model is called either way. The OpenAI Decisions API (`POST /v1/decisions`, `CAREER_DECISIONS_*`) detects this; page help needs a `page_help` choice with confidence of at least 0.6. When Decisions is unconfigured or fails, the routing model's `intent` decides.
  - **Plan next week:** the same Decisions call asks a second question, `next_week_request`, with a 0.9 confidence floor (page help keeps 0.6). An explicit request to plan, set up or schedule next week returns a fixed `reply` that sends the user to the **Plan next week** button on the Roadmap page, with the Roadmap page as `destination` (null on `/roadmap`, where the reply says to use the button on this page), no `offer` or `actions`, and without calling the routing model or the Roadmap adviser. Pip does not plan whole weeks. How-to questions ("how do I plan next week?"), this week, single days or tasks and missed-session replans follow the normal route. Nothing is generated or spent here. An unusable second answer, an unconfigured or failed Decisions call, or a lower confidence leaves the existing behaviour, including the keyword fallback, unchanged.
  - **Free and Premium** — Decisions also classifies plan questions. Pip gives fixed summaries for each plan and comparisons. An affirmative reply immediately after the Free invitation in the same chat gives the Premium summary. Both summaries include an `upgrade_premium` destination that opens the plan comparison dialog, including in saved chats. Opening it does not start checkout. Specific follow-ups use the plan terms and recent conversation.
  - **Actions:** when the message asks for it, the model returns up to five actions: add, plan, move, remove, finish or skip a study task, or change a tracked application's status. Career runs them in order with the owner's bearer through `POST /api/v1/roadmaps/planner/sessions/{add,move,skip,free-times}`, `POST /api/v1/roadmaps/planner/tasks/{remove,status}` and `PATCH /api/v1/jobs/applications/{id}`, so those services still enforce ownership, validation and version checks. Only the listed ids are accepted: missed or next-14-day sessions (at most 40) and open applications (at most 40). Without a start time, add and move use the first free time that day; an add with none becomes an any-time task. A task the user describes in full is added as given (`add_task`); when they ask Pip to plan or design it, `plan_task` sends their `request` and up to 14 named `dates` (empty lets the planner choose) to `POST /api/v1/roadmaps/planner/tasks/curate`, waits up to 180 seconds and reports the planner's `message`, as `failed` when nothing was curated. When Roadmap refuses a Free account's request with 402 `premium_required` because it falls outside its accessible dates, its `detail` (naming the dates Free can plan and asking for the task, its steps and the date) becomes the `failed` summary verbatim, and the user's next message with those details is added as `add_task`, with the title and completion criterion taken only from what they said. Each result has `kind`, `status` (`done` or `failed`), a server-written `summary` and `service` (`roadmap` or `jobs`); one failure does not stop the rest. The summaries are appended to the saved reply message, not to `reply`. Mutation ids derive from the saved user message, so resending a request is not deduplicated.
  - **Other questions:** one `pip_route` model call in Pip's voice receives the current page's label and summary, every page's summary, the live account summary and the chat's last six messages, then writes the reply and picks a `target` from a fixed enum. The helper normally omits the current page. Networking tabs and Roadmap adviser answers can stay on the same page. If the model is disabled, fails or returns an invalid target, a keyword fallback chooses; with no match, the reply asks the user to pick an option.
  - **Roadmap adviser:** the `roadmap_adviser_chat` target (kind `page`, `/roadmap`) is for generating the roadmap, replanning whole weeks and study settings; planning one day or a few sessions uses actions. When `path` is the Roadmap page, the model picks this target and requests no actions, Career sends the message with the owner's bearer to `POST /api/v1/roadmaps/messages`, polls `GET /api/v1/roadmaps/progress` for up to 90 seconds and returns the adviser's saved answer from the workspace as `reply`, shortened to 1,500 characters if needed, with that `destination`. A rejection or failed operation is explained with Roadmap's own message; a timeout says the work is still running; an unconfirmed result says to check the Roadmap. Other pages and the keyword fallback send nothing to Roadmap.
  - **Live facts:** read for each message with the owner's bearer: the saved goal and CV confirmation stamp (Career), saved CVs (`GET /api/v1/cv`), the roadmap workspace with today's and missed sessions and skill levels (`GET /api/v1/roadmaps/workspace`), tracked applications (`GET /api/v1/jobs/applications`) and the account plan. Each read has a short time limit; a failed one is reported as unknown and never fails the request. The raw `path` and tokens are not sent to a model; the only identifiers sent are those of the sessions and applications Pip may act on, with each application's version.
  - The message, reply (with any action summaries) and any offer are saved to the account’s chat: a new one without `chat_id`, otherwise that one, of any `kind` (404 `not_found` when missing, expired or another account’s). Its last six messages are the history, and its `kind`, `href` and `title` are kept. An offer is saved as a second `pip` message.
- `PUT /api/v1/career/pip/records` — Lists a chat held on another screen. Takes a `kind` (`skill`, `roadmap`, `goal`, `goal_refine`, `discovery`, `cv_review` or `quiz`), an optional `subject` that tells apart chats of one kind, a `title` and up to 20 `messages` of up to 4,000 characters each. The gateway and Career accept up to 1 MiB for this path to accommodate Unicode messages. One chat is kept per account, `kind` and `subject`; recording it again moves it to the top. `href` is built by the server. Screens send their latest turns so the chat can be read in Pip’s side chat. Sending `messages` keeps the saved ones, including later Pip turns, and adds those not saved yet.
- `GET /api/v1/career/pip/chats` — The account’s saved chats (`id`, `kind` (`helper` for the mascot’s chat), `href` (null for `helper` and `quiz`), `title`, `created_at`, `updated_at`), latest activity first, at most 50.
- `GET /api/v1/career/pip/chats/{chat_id}` — One chat with its `messages` (`role` `user` or `pip`, `content`, `destination`, `created_at`), oldest first.
- `DELETE /api/v1/career/pip/chats/{chat_id}` — Permanently deletes one of the caller’s saved chats and all its messages from the database (204). A missing, expired or other-account chat returns 404. A chat recorded from another screen is deleted the same way and is listed again when that screen next records it.

A chat’s title is set once from its first message: the routing call’s `title`, “What I can do on <page>” for a page guide, or a phrase derived from the message, at most 60 characters. A chat keeps its latest 200 messages and is deleted 90 days after its last one (MongoDB TTL on `career_pip_chats.expires_at`; reads hide expired chats before the TTL monitor removes them).

## Access and setup

Every public Career endpoint requires a verified account and completed canonical onboarding. Owner checks and no-store responses apply to private data. Services use authenticated APIs rather than foreign MongoDB collections. Environment files remain private and must be configured by the user; agents use synthetic settings. See [application setup](../../docs/setup.md), [OpenAPI](../../contracts/api/career.yaml) and [tests](tests/README.md).

History filters record shape explicitly; older target snapshots are kept as historical data. Records saved in shapes the service no longer reads are rewritten once by the [stored-shape upgrade](../../docs/setup.md#career-stored-shape-upgrade).
URL previews allow five seconds per network operation and one timeout retry within
a 25-second import budget (30-second worker, 35-second gateway). Timeouts, certificate
failures and other connection errors have distinct messages. Imports are
user-requested single-page reads, so robots.txt is not consulted; validated
public-IP pinning and hostname verification remain enforced, and gzip/deflate
responses are decoded within the size cap. Inaccessible sites offer paste/document
actions; LinkedIn, Indeed, Glassdoor and JobStreet are never fetched and the message
names the site and asks the user to copy and paste. Roblox, standard Greenhouse/Lever
and MyCareersFuture job links use public, key-free APIs with validated identity and
original-link/API provenance. Other sites use HTML extraction; accessible JavaScript
shells may use one bounded, sandboxed Chromium render. Blocked/authentication/challenge
pages keep paste/upload fallback. No preview invokes an LLM. Browser dependencies and container sandbox
settings require a Career rebuild/recreate; see [deployment notes](../../infrastructure/docker/README.md#career-url-preview-browser)
and [preview safeguards](SPECIFICATION.md).

## CV assessment handoff — J09 / CV dependency

- `GET /api/v1/career/context/assessment` — Read whether the owner has a saved CV and nonempty successfully extracted skills, through CV APIs only.

Returns `no_cv`, `not_evaluated`, `evaluated` or `unavailable`, with nullable presence/evaluation flags for unknown upstream state. No private skill evidence is returned. The overview links missing/unevaluated data to `/cv`; an unavailable service offers retry. This does not perform a gap analysis. [CV](../cv-service/README.md) owns upload and extraction. [Assessment](../assessment-service/README.md) compares the evidence with the goal.

## Career exploration — J08/J10

- `GET /api/v1/career/context` — Saved CV options and AI availability.
- `POST /api/v1/career/explorations` — Start or resume the one exploration after consent.
- `GET /api/v1/career/explorations/{id}` — Read its structured progress.
- `POST /api/v1/career/explorations/{id}/messages` — Answer, skip or refine with the agent.
- `POST /api/v1/career/explorations/cv/document` — Prepare an optional temporary CV preview.
- `POST /api/v1/career/workspace/direction` — Choose a suggested direction; generate advisory skills and research before continuing the same chat.

Exploration uses a separate LangGraph path. CV context is optional and explicitly
chosen; the UI recommends dedicated CV extraction and explains the temporary
attachment's limitations. Choosing a direction automatically makes it current.

## Opportunity Intelligence — J12/J13

- `GET /api/v1/career/goals/{id}/opportunity-research` — Owner-scoped category status/results; optional `research_id` pins an immutable linked version. Both research tabs display the saved category finding values directly, preserving citations, context and uncertainty. The derived `interview_story` groups interview findings by reported round into three beats (`happens`: format, stages, difficulty and timeline; `asks`: questions; `prepare`: preparation), strongest exact-scope evidence first, with a round `title`, a `summary` made of up to two cited key terms (at most 60 characters, `null` when none are cited) and up to two `tags` copied from its format and stage findings (one mode such as Online or Phone, and one stated length), the stated length again as `duration`, and `wait` listing its `round_gap` findings (the wait before the next round). Findings without a round stay in `general`; `overview` joins up to three cited key terms from those findings (stages, timeline, difficulty, format; at most 90 characters, `null` when none) and `overview_ids` lists the findings it quotes; candidate experience is listed in `experience`. No extra model call or stored data migration is needed. Neither tab requests a rewritten brief. Short display `round_titles` are returned separately: only names over three words in earlier reports receive one cached title-only model pass, leaving all saved findings intact. `employment_type` comes from the saved report; Pip's verified pay findings join the categories marked `found_via: pip` (see [Opportunity Intelligence](OPPORTUNITY_INTELLIGENCE.md#api)). About the role also displays the saved goal requirements and duties verbatim.
- `POST /api/v1/career/goals/{id}/opportunity-research` — Start/reuse/refresh with expected goal/selection versions and UUID idempotency; optional category refresh.
- `GET /api/v1/career/goals/{id}/v2/role-research` and `GET .../v2/interview-research` — Saved version 2 brief for the About the role or Interview preparation tab, for the current goal version and research revision (`ready`, `missing` or `researching`). Neither brief is used by the web app; both research tabs read opportunity findings directly.
- `POST /api/v1/career/goals/{id}/v2/role-research` and `POST .../v2/interview-research` — Generate the brief with `expected_version` and optional `refresh`; 409 while research is still running. The model returns short structured data (camelCase: `summary`, role `facts`/`duties`/`topics`/`pay`, interview `process`/`difficulty`/`questions`/`candidateReports`, `notFound`, `sources`) under word limits stated in the prompt and checked by the server: a breach is retried once, then truncated at a word boundary; hedging filler and takeaways copying report wording are treated the same way. Citations name catalogue keys the server resolves; sources are renumbered 1..N in first-cited reading order with no gaps, and unsupported items are marked estimated. Schemas: `contracts/api/models/role-research-v2.schema.json`, `interview-research-v2.schema.json`.
- The version 1 endpoints below remain for compatibility and are no longer used by the web app.
- `GET /api/v1/career/goals/{id}/interview-prep` — Saved AI suggestions for interview slots (predicted questions with how to prepare, preparation topics, round length and wait) that the latest interview research left empty, for the current goal version, research revision and prompt version. `status` is `ready`, `missing` or `researching`.
- `POST /api/v1/career/goals/{id}/interview-prep` — Generate them with `expected_version` and optional `refresh`; 409 while research is still running. Gaps: missing headline facts (`recruitment_stages`, `application_timeline`, `difficulty`, one item each); per round, `interview_questions` until three exact-scope questions exist (`needed` is the shortfall), `preparation_topics` without an exact-scope finding, `round_duration` when no format or stage finding states a length, and `round_gap` (never for the last round); without rounds, whole-process questions and preparation. Findings from related roles, locations or employment types do not fill slots; they are sent as similar interviews. The model sees the goal's job description (duties, skills with proficiency and context, research skill expectations, non-skill requirements), rounds and similar interviews, never CV or user text. Each predicted question carries `prep` and a `basis` (`jd_skill`, `jd_duty`, `similar_interview`) whose reference the server resolves into `ref_label` and, for similar interviews, `source_ids`. Items are hedged predictions that may include typical estimates, never sourced facts; the frontend marks them as AI-made. Schema: `contracts/api/models/interview-prep.schema.json`.
- `GET /api/v1/career/goals/{id}/role-summary` — Saved About the role digest for the current goal version (`ready` or `missing`).
- `POST /api/v1/career/goals/{id}/role-summary` — Generate it with `expected_version` and optional `refresh`. The goal's requirements (`eligibility`) and duties (`work`) each become up to five short bullets (at most 12 words, up to three key terms in `**bold**`) in `cards`; every bullet cites refs from its own card and may not introduce numbers its card does not state. Research findings are not summarised. Summaries saved in an older `format` are regenerated.

Research starts after the goal is saved. Each requested category uses its own call to the configured OpenAI search model. The interview request can also rate the goal’s skills. Career validates each fact against the provider’s citations and saves each category separately.
It needs `OPPORTUNITY_ENABLED`, `AI_ENABLED` and OpenAI web search.
Availability responses name the missing capability without exposing configuration.
The research tabs only read saved results. Existing results remain available if the provider
fails. No raw JD/CV/chat is added to shared research, and no personal capability gaps or roadmap
are generated. See [design, API, limits and settings](OPPORTUNITY_INTELLIGENCE.md).

## Saved-goal questions — J13

The configured Career model interprets every saved-goal chat turn using a compact catalogue
(up to 1,800 estimated tokens) and six recent messages (400 characters each).
Python retrieves allowlisted owner-linked records, preserving AND/OR alternatives;
answers receive up to 1,600 fact tokens. The same configured model handles comparisons,
goal edits, JD extraction and interview synthesis. Citation and ownership checks
remain mandatory. Follow-up chat can search for missing/current public details; unknown details stay unknown when no usable evidence is returned.
`AI_ENABLED` is the master switch; unused provider/model/chat settings are ignored.
Deployments configure the reasoning model and OpenAI search model independently
as described in [setup](../../docs/setup.md#career-model-and-search-configuration).

Ordinary Q&A sends only relevant projected fields and matching facts, without full
research summaries or the edit schema. Missing facts and refused requests need no
answering call. Every question uses a router before generating a grounded answer.
Independent questions omit chat history; follow-ups include only two short recent
messages. Unrelated tasks are refused. Q&A may perform up to three distinct searches for missing/current public information.
The router summarises the specific public question into a bounded keyword phrase;
Python adds the saved employer/role/location (Singapore when no location is saved) to
the first search. The query can cover more than one country. The second search uses another place the router finds named in the saved goal's summary or
conditions (`related_locations`), such as a base office. Otherwise it searches for
the employer and role worldwide. The third query adds official careers keywords for
the listed market. Empty results or an answering-model `not_found`
permit the next search; a supported answer stops further searches.
Saved information is checked first: the router selects saved conditions that already
state the detail, and search runs only when nothing relevant is saved. Every question is
routed by the model; there are no keyword shortcuts. A `passage_scope` model call labels
each retrieved passage's market (target, other or unknown) and whether it states the asked
detail (for pay, an actual amount). `app/domain/source_scope.py` then requires the target
market, the stated detail, the saved employer, core role words and the router's search
subject, and dated passages must be within three years. Only verified passages are saved
(`scope=exact`); the store re-checks employer, role and age. Unverified passages,
including other-market sources (`scope=related_location`), may inform an answer as
labelled context but are never stored; answers name the country a figure describes and
keep its original currency. Every monetary figure in a reply must appear, with the same
currency marker, in the facts it cites.
Exact excerpts/sources append to the existing owner/version-linked
`question_research` JSON and are reused on later turns; the stored-shape upgrade removes
links to records saved before verification (`saved-question-evidence-v1`). Existing research remains readable. Unanswered details stay unknown;
this path never silently edits the goal. JD chat history remains temporary browser memory.

Provider rejections include safe `provider_error` metadata: HTTP status, known
Google code and rejected field names. This distinguishes invalid keys, unavailable
models, project access, schema and parameter failures without revealing provider prose.
See [configuration and rejection diagnostics](ANALYSIS_CONTRACTS.md#safe-rejection-diagnostics).

## Setup

Public Career endpoints require a verified account and completed onboarding. Private reads
are owner-scoped and responses are no-store. See [workflow/storage and API settings](ANALYSIS_CONTRACTS.md),
[preview safeguards](SPECIFICATION.md), [OpenAPI](../../contracts/api/career.yaml)
and [application setup](../../docs/setup.md). Skill-gap comparisons belong to [Assessment](../assessment-service/README.md) and study plans to [Roadmap](../roadmap-service/README.md).

## Career discovery — conversational targets

Career discovery routes, all under `/api/v1/career/discoveries`:

- Chat: `GET /current`, `POST ''` (returns the one chat or creates it), `GET /{id}`, `POST /{id}/messages`.
- Directions: `POST /{id}/directions/more`, `POST /{id}/directions/confirm` (starts research, 202; 429 for the free monthly allowance).
- Start over: `POST /restart` deletes the chat and the current goal (goal CAS, 409 on a mismatch) and returns a fresh chat.

They implement a career guidance conversation, three suggested directions after a
backend readiness gate, job-listing research for the chosen direction, bounded memory
and model skill synthesis using the configured Career providers. Greetings, usage
help and career/job/internship questions are welcome before any fields are complete.
Exact greetings and basic usage help work without a model call. Discovery's six
model stages use schema-constrained generation. Valid sections survive an invalid
section, with at most one targeted correction after initial generation and an honest
partial-result notice when some details remain unavailable. Discovery requires
strict JSON Schema output from the configured model.
Partial answers guide one useful follow-up at a time, building on prior messages and
saved preferences. Whole recent messages use an 8k-token history allowance within
the request budget; repeated introductions and duplicate follow-ups are discouraged
by the prompt, with duplicate reply/question text suppressed by the backend.
Wholly unrelated requests get
a fixed redirect without changing context or starting research; the turn's model
call performs scope classification. The six clarification topics, the last being
where to work (several places allowed), must be addressed before directions are
suggested; explicit unsure/skip answers are accepted, and unsure places search Singapore. Role scope can
stay broad without a separate broad-exploration or industry question.
Discovery restores the latest owner-scoped MongoDB conversation after refresh or
re-entry, including after goal confirmation. Empty chats show a fixed Python
introduction excluded from model history. Starting returns the existing chat, so an
account never has a second one. Opening or creating an empty chat makes no
model/search calls. Chat remains open during research
and supports source-linked follow-up questions.
Discovery assesses and ranks candidates by relevance and available employer metadata;
faithful paraphrases are accepted and rejected evidence gets one replacement search;
usable sources survive replacement shortfalls, with honest coverage warnings;
truncated extraction batches split without discarding completed source work.
The chat summary groups findings under headings with inline citations and a bold
closing invitation to ask questions or refine the goal. Skill edits go through
messages and, once research has saved a goal, rebuild it at once from the saved listings; the frontend has no separate editor panel. Validated results
automatically publish all goal fields through the shared persistence path; there is
no in-chat save action. Failed or superseded work preserves the current valid goal.
No CV is needed. See [Career Discovery](CAREER_DISCOVERY.md) for exact routes, models,
configuration, evidence rules, recovery and verification. Saved-goal question APIs remain
available while research is waiting; the chat UI keeps its composer open while the combined overview is being prepared.


### Compact goal/research responses

The saved content appears once in `current.goal`; edits update the same goal ID/version.
There is no original-content restore action; startup clears its retired stored copies. Poll `/workspace/progress` and
`/goals/{id}/opportunity-research/progress` for lightweight state; load full goal/findings
only when their versions change. Finding evidence is fetched on expansion through
`/goals/{id}/opportunity-research/findings/{finding_id}/evidence?research_id={id}`.
Standard responses omit source excerpts, quotes and duplicate interview structures.
Opportunity finding quotes are labelled search-model summaries of their page. The finding wording is shown directly
in chat; no second model grading, rewrite or overview-selection call is made. Missing information
is a successful “not found” result, not a category failure. See [the contract](ANALYSIS_CONTRACTS.md#canonical-goal-and-compact-reads--28-october-2026).

Category outcomes distinguish irrelevant results, absent facts, validation failures
and provider failures. Category refresh preserves cached findings and retained source
links. See [outcomes](OPPORTUNITY_INTELLIGENCE.md#outcomes-and-recovery).

## Assessment producer handoff — G01 integration

`GET /api/v1/career/assessment-input` is an authenticated read-only current goal/selection and owner-linked research snapshot. It includes additive canonical skill IDs/registry versions and source-grounded job dates; it never starts a comparison or acknowledges a goal for CV clarification. The separate [Assessment service](../assessment-service/README.md) owns new analyses. Original analysis-v1 schemas remain compatibility contracts.

After a write commits a change to that snapshot (goal creation, replacement, edit, refinement or deletion, selection changes, or research linked to or written into the goal), Career calls Assessment's private `POST /internal/v1/assessments/inputs-changed` with `{"source":"career"}` and the owner's bearer as received (`ASSESSMENT_SERVICE_URL`, default `http://assessment-service:8000`; 2-second timeout). Changes in one request send one call after the response; research or discovery work a request started sends one call per later change. Failures are logged without the bearer and never affect the write. Work started without a request, such as the research and discovery recovery sweepers or startup migrations, has no bearer and sends nothing; Assessment refreshes when the owner next reads it.

Job-identity grounding checks retain safe field/issue metadata for automatic
repairs: missing evidence, a quote absent from the source, an identity value absent
from the source, or an invalid public identity field. Model/source values remain
private. Valid JSON alone never bypasses these checks.

Clear standalone assistant tasks and instruction-override requests are rejected
before model inference. Genuine job requirements still pass the model scope gate,
and positive classifications require exact source evidence.

Extraction uses its full `ExtractedJD` schema rather than accepting any
syntactically valid JSON object. Unknown top-level fields, flattened skill objects
and echoed request envelopes remain validation failures. Schema enforcement does
not establish semantic completeness: live models may omit named skills or
misassign priorities, so synthetic checks must not be treated as verification of
the full extraction/research/chat journey.

Saved-goal chat accepts additional messages while the agent is working. Messages
queue in page memory and run in order after a goal is available, using the latest
goal version and preceding completed reply. Each failed turn can be retried with
its original receipt without replacing a newer draft or blocking other messages.
Leaving/reloading discards this temporary queue. Employer adverts
with duties/qualification sections get one scope recheck after a negative
classification; application instructions, resume references and AI duties are job
content. Source grounding and unrelated-task rejection still apply.

Career Goal skills include whole-number planning targets and tier-based `importance_points`. Career combines the role and tier with skill-specific experience and the depth called for in duties or linked research. Overlapping evidence counts once. The employer's required proficiency can set a floor, or cap a skill the duties barely use. See [role competence targets](SPECIFICATION.md#role-competence-targets).
Each goal skill also lists up to 8 `sub_skills` written by the Career model (name and `essential`/`important`/`supporting` importance); elo adds ids, canonical skill ids and targets below the skill's target, and goal edits cannot change their importance. Skills that have none (older goals, skills the user adds or renames) are filled in the background after a save or when the goal is read; see [the specification](SPECIFICATION.md#sub-skills).

## Account deletion

Private `DELETE /internal/v1/career/account` (called by Profile) erases the owner's goals, chats, research runs and checkpoints; shared public research stays.

## Private admin reports

`POST /internal/v1/career/admin/records` returns the current goal and target skills for one account to Profile. `POST /internal/v1/career/admin/presence` returns only the requested account IDs with a current goal. Both require a separate records token and have no public gateway route.
