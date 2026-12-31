# Service ownership and user-story mapping

| Service | Story groups | Owned data |
|---|---|---|
| Profile | P01-P16; C07 manual declarations; Premium billing | Accounts, email verification, revocable sessions, the Stripe customer link, Premium access, week tokens (bought and monthly) and the extended access date, canonical onboarding and education, planning preferences, profile versions and manual capability declarations |
| CV | C01-C09, with C07 composition | Saved CVs, ingestion state, the latest extraction graph state per CV, extracted facts/skills and bounded evidence, CV-specific correction/removal overlays, clarification questions/answers, processing operations, explicit saved-CV selection and private resumable CV conversations |
| Career | J01–J13; G01–G07; SCRUM-282/310 | Canonical career_goals, one career_state workspace and CV confirmation stamp, public interview/opportunity research, workflow checkpoints, saved Pip chats (90 days after the last message) and read-only Evaluation input exports; raw JD text is kept only in an unfinished background operation, for at most 24 hours |
| Assessment | G01–G07 | Immutable Evaluations in `skill_gap_analyses`, comparison checkpoints, skill points from completed Roadmap tasks, and closing plans in `roadmap_assessments` |
| Roadmap | R01-R09; E01-E07; T01-T06; A02-A04 | Study settings, consumed planning-input snapshots, milestones, timed sessions, progress history, self-reported outcomes, and proposed and applied revisions |
| Jobs | No Jira stories yet | Live Singapore listings, private tracking and pasted links. Development additionally owns local test application reviews, receipts and duplicate protection. |
| Socials | Network | Member profiles, photos, expert applications, review, approved and curated listings, bookmarks, member connections, private messaging, career matching, weekly availability, bookable windows, booking decisions, private follow-up and reports. In development, Socials also owns imported event listings, private event bookmarks, community events and registrations. |
| Notification | In-app notifications | Per-account in-app notifications (section, title, body, optional action label, in-app link, read time) with a unique dedupe key per account; the newest 200 per account are kept |
| Dashboard | D01-D06 | No persistent domain records; aggregate responses |
| Review | A01 orchestration; S01-S06 | Planned only: review state, pace analysis, schedules and approval preferences; no ASGI application, Compose service or gateway route |

## Synthetic feedback

Profile owns the [opt-in feedback demo](../../services/profile-service/FEEDBACK.md).
Only signed-in tester intake goes through the gateway. A separately started
Profile console reads and updates the same isolated `product_feedback`
collection using its own operator authentication and collection-only MongoDB
role. Its internal networks reach only the fixed loopback listener and MongoDB.
It projects issues from approved reports and reads a small source catalogue.
Removing an owner invalidates dependent investigations. Separate, optional
provider commands use only bundled examples with no access to the demo network
or database. Decisions can veto a fixture before its local investigation.

## Shared skill display categories

`elo_shared.skill_groups` is the one classifier for skill display categories. CV, Profile and Career return its result as `skill_groups` on read responses; the frontend only displays it. Categories are never stored, hashed or used to compare skills, so changing them invalidates nothing. Use `canonical_skill_id` for identity.

## API dependencies

- CV -> Profile: validate account/session, read account declarations with their revision, and submit conversational capability additions, saved automatically from chat, through the existing declaration API.
- Profile -> CV: validate ownership, version and supporting skill evidence for an explicitly chosen matching CV item before a manual attachment; no CV is needed for a plain declaration.
- CV -> Career: authenticate and validate the owner’s selected confirmed target, skill IDs and exact target/selection versions for relevant clarification. After local CV erasure, call private `DELETE /internal/v1/career/pip/cv/{cv_id}` with the owner's bearer to remove the matching saved Pip review.
- Profile -> Socials/Jobs/Roadmap/Career/CV/Notification/Assessment: account deletion calls each service's private `DELETE /internal/v1/<prefix>/account` with the owner's bearer, Assessment last. Each route needs a verified session (not finished onboarding), erases only that owner and is safe to repeat.
- Career -> Profile: validate the account/session and completed onboarding.
- Career -> CV: read owner-scoped saved metadata and effective evidence through the CV API; preserve CV identifiers and provenance in its internal projection. Evaluation uses shared canonical identities and complete input revalidation; this Career CV projection remains a compatibility read.
- Career -> Roadmap/Jobs: for the Pip helper only, through their public APIs, forwarding the owner's bearer. Career reads the owner's roadmap workspace and tracked applications, and writes only what the user asked Pip to do: curate, manually add, move, remove, finish or skip study tasks, and change an application's status. A planning message sent to Pip from the Roadmap page is forwarded to Roadmap's own adviser (`POST /api/v1/roadmaps/messages`), whose operation Career waits on through `GET /api/v1/roadmaps/progress` before showing its answer; the adviser decides and makes any roadmap change. Roadmap and Jobs keep enforcing ownership, validation and version checks. The reads are best-effort and transient: nothing is stored, and a failure leaves that information unknown. The workspace read resumes pending roadmap work exactly as opening the roadmap does. A failed write is reported to the user and is not retried.
- Assessment -> Profile/CV/Career: Read authenticated source snapshots and current versions, plus Career skill expectations, interview research, and interview-prep suggestions for the roadmap Assessment.
- Profile/CV/Career -> Assessment: existing callers send a best-effort `POST /internal/v1/assessments/inputs-changed` after a committed source change. Assessment acknowledges the notice for compatibility. `GET /api/v1/assessments/current` reads live source versions and resumes accepted pending work. An explicit `POST /api/v1/assessments` starts a new Evaluation.
- Roadmap -> Assessment: Read Evaluation, context, and freshness. Generate and read closing plans with `POST` and `GET` on `/internal/v1/assessments/roadmap`. Sync completed task skill points, which Assessment applies on read without changing the saved Evaluation.
- Roadmap -> Profile: session validation, baseline planning inputs and declarations; explicitly confirmed practice evidence is written through the Profile capabilities API. Roadmap spends a week token through the internal `POST /internal/v1/profile/week-tokens/spend`, idempotent by key, which extends the account's `premium_acc_access` date by seven days. Roadmap owns plan-specific study blocks, previews, active roadmaps and sessions.
- Roadmap owns access to generated plan details. Browser views, Career's Pip helper and Dashboard read the owner's visible Roadmap data. Manual study tasks stay visible alongside the locked plan dates.
- Planned Career -> Profile: versioned background/planning inputs; manual additions use the Profile declaration API, while CV-specific corrections use CV.
- Jobs -> Profile: validate the account/session and completed onboarding; `sort=recommended` additionally reads manual declarations.
- Jobs -> Career/CV for `sort=recommended` reads the current goal and selected CV skills to rank live results. Other search orders do not make these reads.
- Jobs -> CV in the optional development pilot reads the owner's ready CV summaries and selected original using the owner's bearer. The only receiver is local to Jobs. It never sends a file or applicant data to an external service.
- Socials -> Profile: validate the account/session and completed onboarding. Private work-email code requests use Profile’s SMTP and rate limits. Socials owns the private application, proof timestamp and approval. Any onboarded account can apply. Profile supplies the effective Premium plan for discovery and new bookings. Socials checks the verified login email against its reviewer allowlist. Members on either plan can publish a profile with adult attestation and respond to inbound requests.
- Socials -> Career: read the current goal’s role and company for matching published experience, plus field and canonical skill IDs for expert recommendations. Socials never sends the goal to other members. The browser supplies only the profile fields the owner saves. Socials has no access to CV documents. The browser reads confirmed chats from Socials to show follow-up in Roadmap. Pip uses fixed Career destinations for networking. The browser resolves live matches and host status through Socials without sharing directory entries, conversation IDs or booking details with Career.
- Socials -> Career and CV in development: the optional [event catalogue](../../services/socials-service/EXTERNAL_EVENTS.md) reads the current goal and the owner's combined Skills Profile to explain recommendations. It keeps only public provider snapshots and private bookmark identifiers. CommunityGoWhere and Engineers.SG receive no member information.
- Notification -> Profile: validate the account/session and completed onboarding for the public `/api/v1/notifications` routes. The owner is Profile's account `id` from `GET /api/v1/profile/auth/session`.
- Services -> Notification: a service creates a notification for an account with `POST /internal/v1/notifications`, sending the shared `NOTIFICATION_INTERNAL_TOKEN` as `X-Notification-Token` and the recipient's Profile account `id` as `account_id`. This is the only route that accepts the token, and the token grants nothing else; with no token configured the route refuses every call. The gateway never exposes it. Compose gives the token and `NOTIFICATION_SERVICE_URL` only to `notification-service` and the emitters below.
- Roadmap -> Notification: after a background week or adviser-chat operation is saved, Roadmap notifies the owner that a first or next week is ready (not a revision) or that Pip replied in the Roadmap chat. A workspace read notifies the owner when missed sessions first appear in a week and as they reach 5, 10 and 20.
- Socials owns development-only [community events](../../services/socials-service/SPEC.md#community-events) and embedded registrations. Profile supplies the verified onboarded member on either plan. Calendar reads only that member's hosted and confirmed dates through Socials. These dates never become Roadmap sessions.
- Socials -> Notification: after the change is saved and the response is sent, Socials notifies the other party of coffee chat requests, acceptances and new messages. Development-only event registration and withdrawal notify the organiser and registering member. Event edits and cancellations notify confirmed attendees. Notification checks the [hosting switch](../../services/notification-service/SPEC.md#event-notices) on delivery and when building the bell list and unread count.
- Emitters send best effort with a 2-second timeout, no retries or redirects, and a dedupe key that names the event, so a replay never duplicates. A blank token sends nothing; a failure is logged without personal data and never affects the user's change. Career sends nothing: every Pip helper reply is produced inside the user's own request.
- Planned Roadmap -> Review: verify the current automatic-application policy.
- Dashboard -> Profile/Roadmap/Assessment: session/background validation and passive owner-scoped progress/assessment snapshots, with bounded version rechecks; no cross-service database access. The home dashboard instead uses browser calls to the domain APIs; it does not consume this aggregation API.
- Planned Review -> Profile/Career/Roadmap: read inputs, request a revision, request authorised application.

Browser authentication uses Profile-issued HttpOnly cookies. The gateway requires
the matching public tab marker and browser custom header, then supplies the existing
owner bearer to private services. Services continue to validate that bearer through
Profile; no service reads another service's session collection.

Profile calls Stripe for Checkout, the customer portal and subscription status.
Stripe delivers signed webhooks through the gateway. Career, CV and Roadmap
continue to read the effective plan through the Profile session API.

Records are read through APIs, never another service's collections. Public endpoints
verify ownership. Current CV/Profile calls forward the revocable owner bearer and
keep both services private; public IDs do not confer access. A future autonomous
service caller needs an explicit authenticated service identity plus validated
owner context. This slice does not introduce that separate credential protocol.
Private admin record and presence reads use the separate `ADMIN_RECORDS_TOKEN`.
The Notification write route trusts a shared service token instead of an owner bearer. It only creates notifications and returns the one
matching the sent dedupe key; it cannot list, change or delete them.

## CV extraction runtime

CV runs a LangGraph for parse/extract/validate/prepare-review and at most one source-grounded repair, saving each state change in a CV-owned checkpoint so an interrupted run resumes. The existing ingestion worker owns durable jobs, leases, model budgets, final CAS publication and reconciliation. Extraction/repair and conditional semantic-evidence checks request schema-constrained output by default; formatting equivalence passes locally, and paraphrases need model approval against cited source blocks under the same budget/lease; backend evidence and date checks remain authoritative. Graph state is not streamed or sent to external tracing. Conversation routing and clarification interpretation remain separate. See the [CV harness specification](../../services/cv-service/SPEC.md#extraction-runtime-harness).

## Saved CV deletion

CV owns source deletion and recoverable cleanup of private originals, extraction/history and CV-linked conversations. A content-free deletion receipt fences workers/stale upload replay; the existing upload ledger credits capacity only after cleanup. Conditional selection clearing preserves a concurrently selected different CV. Profile manual declarations, other CVs and immutable Assessment/Roadmap snapshots are retained; consumers revalidate unavailable source references through APIs. See [deletion semantics](../../services/cv-service/SPEC.md#delete-a-saved-cv).

## C-facing ownership and compatibility

The supplied logical `users` collection is the existing physical `accounts`
authority. Its UUID `id` is canonical `user_id`; the authentication `owner` string
and all account/P-series records stay intact. No ObjectId migration or second
user collection is required. CV IDs are opaque API strings and application code
validates referenced ownership and versions; MongoDB does not enforce foreign keys.

CV-specific contributions, extraction corrections and removals stay with their
source CV. This replaces the earlier proposed import of all clarified capability
data into Profile. Manual declarations are embedded in the account so they exist
without a CV and survive uploads, replacements and selection changes. Attachments
preserve source identities; repeated text is not independent proof. Unknown
proficiency, duration and independence remain unknown.

One CV-owned `cv_selections` operational record per user stores the selected CV
and its revision. Upload alone leaves the selection unchanged. On first successful
extraction, the newest ready CV becomes active if the captured selection revision
still matches. Reprocessing respects the user's later choice. Declaration mutation
receipts and CV operation/history metadata are operational records allowed beside
the five logical domain collections; they do not add competing capability stores.

CV also owns the bounded `cv_upload_capacity` operational ledger. Its journaled
CAS reservation covers record counts and private original bytes before publication
in the private `cv_originals` collection. Shared POSIX file locks and generation-bound recovery preserve the
standalone MongoDB deployment. Capacity is released only after original bytes are
removed; saved evidence/history remains. Per-account quotas and legacy bootstrap
rules are specified in the CV service, and public listings use projected keyset
pages rather than loading every full history.

CV uses hashed account identities for its POSIX lock files. They limit
concurrent model calls per account for the duration of each synchronous
provider callback. This limit does not cap daily provider usage.
Routing, extraction and clarification use the same guard; cancellation cannot
release a slot while its thread continues. No Career budget or new capability
authority is introduced.

Effective input retains CV ID, extraction/effective version, selection version and
declaration version. A consumer also retains its confirmed target version and any
Profile version actually used. Revalidation around assembly detects changed
inputs; this is not a cross-service transaction. Historical analysis inputs must
remain immutable. Career persists one canonical current goal in `career_goals` and its pointer/workspace in `career_state`. JD and discovery share that authority. Automatic saving is independent of CV confirmation: `career_state.cv_confirmation` records goal ID, goal version, selection version, projection hash and confirmation time. Reads reject a stale stamp after an edit or replacement, without deleting earlier CV facts. The acknowledgement does not advance the goal or selection version. It has its own bounded retry receipts.

The projection retains up to 200 named skills and 100 complete non-skill requirements, including source identities, categories, origins and AND/OR alternatives. CV derives its name-based skill relevance keys without claiming equivalence to Career's registry or mastery. Qualification conditions use neutral education matching. Other requirement categories stay generic, unresolved context; exact source relevance never infers citizenship, location or eligibility from unrelated CV text. Full descriptions/evidence remain bounded at 600 characters, without truncation.

Career's startup migration retains each account's selected canonical goal and removes unused goal copies. The stored-shape upgrade (`python -m app.workers.upgrade_stored_shapes --apply`) drops the retired `(user_id, create_key)` index. CV retains exact goal/selection/extraction versions when preparing prompts and rechecks them before publication. A confirmed goal or completed clarification is not an assessment or readiness claim.

## Clarification interpretation and reconciliation

CV retains original answers separately from validated, source-scoped interpretations.
Attribution, assistance, known values and uncertainty live at individual skill-source
scope; denied team support does not erase another source. Partial dates retain their
precision and never imply months using a skill. Career's confirmed projection preserves qualification/date relevance and generic requirement context, bounded evidence, original provenance and alternative groups.

Changed extraction candidates and explicit replacement comparisons stay in the CV
aggregate until the user accepts mappings or keeps the prior result. Reapplied answers
preserve origin/history and require fresh interpretation. Profile remains the owner
of manual declarations and explicit attachment changes; CV assesses current source
fingerprints through its own records, without editing account data on reads.

The additive target-bound analysis-input envelope includes the confirmed goal and
complete CV/declaration/selection revisions. It rejects unfinished interpretations
and changed inputs during assembly. This is a captured snapshot requiring consumer
revalidation, not distributed atomic admission or result-specific stale tracking.

## Conversational CV review

The CV service owns `cv_conversations` as operational records, separate from the
five logical domain authorities. A conversation references one CV or has no CV for
manual-capability entry. Profile remains the authority for those declarations;
CV never writes Profile's database. Conversation messages and action receipts
are private, owner-scoped data, not shared interview research or a second skill store.

Conversation revisions do not advance CV evidence versions. Messages are saved
before provider routing; typed action proposals pass ownership, source, version
and domain validation before execution. Ordinary clarification answers use the
existing interpretation lifecycle. Explicit corrections, removals and manual
additions require a user action. A reply explaining a question changes no evidence.
Additional factual turns retain earlier explanations and their provenance; a
correction changes only the affected source/fields.

History is paginated and bounded per segment. A full segment remains readable
while an explicitly started continuation links back to it. Saved conversations
do not expire automatically. Raw message content stays off browser storage and
logs. Existing saved clarifications are displayed as earlier records, not invented
assistant dialogue. Detailed limits and API states belong in the
[CV specification](../../services/cv-service/SPEC.md) and API contract.

Each action has an independent receipt. A message requesting several actions may
partially succeed, particularly across CV and Profile; recovery retries unfinished
actions rather than claiming a distributed transaction. Pending action cards
remain tied to the original source/version context. Career continues to own
canonical goal editing, confirmation and future analysis; finishing a CV conversation does
not generate an assessment or roadmap.

## P04–P06 ownership decision

The latest Jira stories and subtasks place declared planning preferences in the
existing versioned Profile aggregate. Profile owns the date-only application date,
normal weekly capacity and temporary availability periods; all edits use the same
owner/version boundary. This supersedes the original roadmap-owned P04–P06 mapping.
Roadmap will consume a snapshot through an API and own scheduling/results. It must
retain the source profile version, planning revision and explicit calendar context.
The Roadmap adviser supports reviewed plan generation and weekly workloads. Result-specific push notifications and scheduled adaptation remain planned.

## Career research and discovery

LangGraph runs inside Career. Career model inference uses an HTTPS OpenAI-compatible adapter and defaults to OpenRouter. Career uses OpenAI's native web search directly for public research. Opportunity Intelligence sends one OpenAI web search request for each uncached category. A retry can reuse the successful categories. Public retrieval uses only permitted public role/employer context, with owner-linked reports and typed citations. Private CV evidence, manual declarations and CV conversation messages do not enter shared research. Discovery and JD intake publish through the same goal persistence path automatically; Discovery research runs only for a direction the user chose from three suggestions. Discovery publication checks the captured selection revision and active conversation marker; a restarted chat, a new JD or a changed goal prevents stale replacement. CV-context acknowledgement remains separate. Each account has one Discovery conversation in `research_contexts`, resumed after refresh/re-entry. Start over deletes that conversation and the current goal through the goal store's version check, then opens a fresh one. Messages outlive workflow checkpoints. Current goals use owner/version-checked edits; research revisions remain immutable and compact progress/evidence reads avoid repeating full source payloads.

Career's 512 KiB CV transport/projection admission limit is separate from CV's 12 MiB stored-record boundary and conversation limits. An over-limit response is actionable failure, not an empty CV or permission to truncate sources. Model-specific context selection remains separately bounded. Synthetic provider tests do not measure live-provider quality, cost or comparative usability.

## Evaluation and roadmap Assessment

Assessment service stores immutable Evaluations in `elo_assessment.skill_gap_analyses`. The existing `/api/v1/assessments/*` routes still serve Evaluation. Assessment service stores closing plans in `elo_assessment.roadmap_assessments` and reuses them while the inputs are unchanged. Only the Roadmap page shows those plans.

Evaluation pins the Career target revision and skill versions. A new target locks edits to the previous plan. A refinement identifies changed requirements while retaining accepted progress. The roadmap Assessment combines the saved Evaluation with Career’s per-skill depth and examples, interview research, and interview-prep suggestions. For goal skills with rated sub-skills, Assessment rolls their levels and targets up by importance, counting unrated levels as zero. It writes one closing plan per job skill or interview preparation gap, with steps that can target sub-skills in gap-priority order. Each plan describes the baseline and target, with ordered steps that specify completion criteria, expected levels, and model-written tasks.

Profile continues to own baseline P04–P06 defaults. User-chosen preparation target/ongoing horizon, weekly/day budgets and learning preferences are specific to the Roadmap plan and do not silently edit the Profile baseline. Day-specific scheduling supersedes the old equal-seven-day assumption only in this planner. The adviser provides recommendations and the user chooses scope and activation. The current skill level includes points from completed Roadmap tasks. Reopening a task removes its points. See [Assessment](../../services/assessment-service/SPEC.md) and [Roadmap](../../services/roadmap-service/SPEC.md) for implemented behaviour and remaining limits.

## Guided Skills Profile

Profile embeds independently versioned manual `skills_profile` entries, per-skill
support dimensions and area dispositions in accounts. Explicit review publishes
manual skills through the existing declaration authority with stable source entry
IDs. Namespaced receipts reuse `capability_mutations`; there is no new domain
collection. Onboarding fields are read-only context for this flow.

CV owns the intake conversation, backend field-selection policy, separate semantic
support verification and model-written questions. It accesses manual facts only
through Profile APIs. Uploaded evidence and its answer history stay CV-owned.
Basic source review has no Career dependency; confirmed target-specific preparation
and Evaluation remain separate. A CV-owned effective-version review
stamp records summary review without asserting mastery. Both diagrams and API
contracts describe these additive fields.

## Agent-led CV interview

Uploaded-CV skills review keeps its durable transcript and bounded interview memory
in CV-owned `cv_conversations`; original and clarified `review_evidence` stays in
`cvs`. Provider context is transient and assembled from committed evidence, recent
turns, exact preference quotes and retrievable source answers. The agent chooses
interview structure; the harness validates ownership, evidence, coverage, repeated
questions and source-specific skill estimates before publication. User stop preserves
paused partial progress. No new service/collection, cross-database access or
automatic practical assessment is introduced. Manual-only intake remains Profile-owned.
See the [harness](../../services/cv-service/INTERVIEW.md).

## Skills Profile review statements

Uploaded-CV review treats relevant user statements as authoritative over CV/earlier
facts at the same source/field/skill scope. The chat validates topic relevance and
typed structure, with authenticated ownership, reference, capacity and CAS/lease
fencing. It does not call the evidence-alignment verifier for review statements;
extraction and legacy target-specific clarification retain their own checks.
The original CV and literal answers remain in CV-owned history. Stable topic IDs
and coverage stay in existing conversation memory; progress counts experiences
needing clarification, with no new collection, dependency or service boundary.

Uploaded-CV review limits each source topic to two issued questions, covering
material ambiguity using the CV as context. Scope, personal responsibilities and
self-reported replication confidence are optional clarification areas. Counts
rebuild from CV-owned question history across conversation segments. Confidence
does not establish proficiency, and assistant prose omits internal evidence IDs;
structured provenance remains CV-owned.

A deterministic post-validation extraction graph node prepares review from validated
CV facts. Interview context rebuilds the same ambiguity projection from effective
evidence, including older saved CVs. Clear sources need no interview; uncertain
personal/team responsibilities receive specific clarification. No new service,
collection, provider call or cross-database dependency is introduced.

CV baseline review evaluates source-specific project skill application from CV
and review facts. One whole project or job has a two-question budget; other
projects and jobs retain independent budgets. CV detail derives `skill_estimates` on read
from saved evidence and reviews, without a separate skill store.
This baseline does not create an Evaluation result or assert practical mastery.

The complete CV baseline projection and insufficient-evidence diagnostics remain
CV-owned backend/planner data. Public CV/conversation projections expose only
supported estimates; UI filters legacy entries too. Relevant responsibility and
application gaps drive the two-question project budget, not a field checklist.

CV keeps question skips as source-scoped uncertain review dispositions derived
from its saved clarification receipts. Explicitly skipped/unknown ownership may
close with gaps and never becomes verified competence. Failed-plan deferral is
CV-conversation-owned, source-fenced and preserves saved answers while moving on.

## Timed roadmap

Generate returns HTTP 409 immediately if the Evaluation is stale. Once it has a current Evaluation, Roadmap calls the internal Assessment API and saves the closing plans on the roadmap. Roadmap derives its gaps from those closing plans. It writes a brief for each week sized to that week’s usable hours. Brief items reference closing-plan steps and tasks. Detailed daily tasks belong to the second operation.

The week agent (`app/planning/week_agent.py`) turns a week’s brief into detailed tasks. Roadmap starts week one on the next progress read. The user starts later weeks by choosing to plan the next week. If week one fails twice, the roadmap opens with a notice.

The planner no longer asks users to confirm experience against gaps. Users can still explicitly confirm separate proposals to write practice evidence to Profile. See the [Roadmap specification](../../services/roadmap-service/SPEC.md).

## Analytics

Self-hosted Umami is third-party infrastructure with its own PostgreSQL database. Only the private admin portal reads its site statistics through the Umami API. The portal owns administrator identities, sessions and audit records in elo_portal. It calls Profile with a private token for session validation, metrics, record lookup, conditional grants and owner-managed account and domain access. Profile reads submitted Google Forms answers for waitlist matching. Profile uses a separate records credential to request a fixed projection from CV, Career, Assessment, Roadmap or Jobs for one verified account. The workspace gateway routes only the membership check and guarded portal paths. It has no customer database credentials. The browser reaches only its tracker and event collection routes through the gateway. See [analytics setup](../setup.md#analytics-umami).

## Job search

Jobs owns live public board aggregation and private tracking in `elo_jobs`. Searches query configured Greenhouse, Lever and Ashby boards at request time and filter transient results without a listing catalogue or scheduled worker. Recommended ranking reads the owner's current Career goal, Profile declarations and selected CV skills through APIs. These inputs stay internal. External searches only generate browser links. Partial failures are visible and current availability of saved jobs is unknown until checked with the employer. Career's single-job URL intake remains separate.

Real applications take place on the employer site. Jobs persists private snapshots, dates, notes and self-reported history. The [development pilot](../../services/jobs-service/APPLICATIONS.md) uses a local receiver, a short-lived review digest, owner-scoped duplicate protection and test receipts. It stores no applicant answers or original CV. Profile account deletion covers all owner records. See the [Jobs specification](../../services/jobs-service/SPEC.md).

Phase 2 allows Assessment to capture saved Profile declarations without a selected
CV. Its source-mode and nullable CV revisions distinguish that snapshot from the
CV-plus-Profile path; a selected invalid CV never silently falls back. Goal-relative
comparison/scoring belongs to Assessment. Assessment applies the approved evidence-role-v2 rubric; CV continues owning
goal-independent source estimates.

Career owns role competence targets and public-research calibration; CV owns quoted skill self-rating facts. Assessment reads both through the existing APIs and enforces evidence-role-v2 ceilings, with absolute evidence levels separate from role-relative progress. Self-ratings never override assessed evidence. No new service, collection or cross-database access is introduced.
