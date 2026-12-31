> The current single-workspace LangGraph flow is described in [ANALYSIS_CONTRACTS.md](ANALYSIS_CONTRACTS.md). It supplies the canonical goal/workspace. CV clarification uses a separate explicit acknowledgement of that exact current goal revision; preview input safeguards below remain unchanged.

The workspace and lightweight progress responses include setup tasks. Before a workspace exists, the async JD operation reports progress on validating the source and extracting its skills. Opportunity Intelligence saves each research category before it assembles the summary. Retrying keeps completed categories in the same run. The interview-only workflow uses a single research task.

# Career Goal previews and exploration

## Current scope

The user's revised scope on 25 October 2026 supersedes the earlier source-storage
plan for J01/J06/J07 previews. J08 exploration and J09 goal confirmation are also
implemented. Previews must not persist raw or extracted source text. An unfinished asynchronous extraction holds its submitted input in `career_operations` until completion, failure or expiry. The preview endpoints do not perform AI processing or save structured goals.
Implemented AI/provider workflows and data contracts are described in
[ANALYSIS_CONTRACTS.md](ANALYSIS_CONTRACTS.md). Raw-source recovery stays excluded; J02–J04 structured review and J08/J09
structured exploration/goal persistence is implemented separately.

Career owns input processing. The frontend uses `/career-goal`, directly below
Home, with three methods. Each draft stays in React memory and survives switching
methods while the page remains mounted. Auth/account changes remount or remove
private state. Imports are aborted/ignored after method switch or unmount. Sidebar
link navigation warns before discard; browser refresh/tab close uses beforeunload
where supported. Reload/leave loses input. No preview source data goes into localStorage,
sessionStorage, Next.js server caches or MongoDB. Browser document history/undo
behaviour is browser-managed, not a saved elo draft.

## API and authentication

The original preview POST routes remain available; J08/J09 routes are listed in
the service README and generated OpenAPI contract. `/health` is container-only. Each import validates the session by
calling Profile's existing `/api/v1/profile/auth/session` over the private backend
network, forwarding the bearer. It then reads `/api/v1/profile` and requires the
canonical `onboarding_complete=true` marker before processing (otherwise 403).
Require a verified account, reject revoked or
invalid sessions and fail closed on Profile outages/malformed responses. No client
owner ID, shared database access, new auth bypass or new Google flow is used.

No-store headers apply to success/errors. Validation and processing errors avoid
returning traceback/secret/source internals. Gateway and Career access logs are
disabled for imports; request bodies/URL fields/documents are not logged.

## Limits and processing

- Job descriptions: 8,000 Unicode code points (temporary CV previews remain 20,000). Pasted input can be edited above the
  limit with a clear error; it is neither submitted nor silently truncated.
  Imported over-limit previews are rejected with a paste-one-description fallback.
- URL input: at most 2,048 characters; request at most 16 KiB.
- Website response: at most 2 MiB, standard HTTP/HTTPS ports, identity, gzip or
  deflate encoding (decompressed output is also capped at 2 MiB; other encodings
  and corrupt bodies are rejected), at most three followed redirects and
  five-second network operations. A timed-out request gets one retry within the
  shared 25-second import deadline, including at a redirect destination. Access
  restrictions and TLS certificate failures are not retried. Certificate, TLS and
  other connection failures have distinct safe messages.
- User-requested fetches: an import reads one page a person pasted, so it is not a
  crawler and does not read or apply robots.txt. Requests identify as
  `Mozilla/5.0 (compatible; eloPreview/1.0)`, prefer HTML and send
  `Accept-Language: en-SG,en`. Sites decide access on their own servers: their
  refusals and challenges below always stop the import.
- Blocked sites: page 401/403/429 responses and sign-in, captcha or verification
  pages stop the import. The job aggregators LinkedIn, Indeed, Glassdoor and
  JobStreet, whose terms forbid automated reading, are refused before any network
  request (including as redirect or renderer destinations).
  Pin connections to validated globally routable DNS addresses; reject mixed
  private/public results and private/loopback/link-local/metadata destinations.
  HTTPS verifies the original hostname using TLS and never follows unchecked DNS.
  Redirect destinations are validated before the job page is requested. Never use supplied credentials or browser-session cookies. Ordinary HTML parsing does not execute scripts.
- Public job API adapters: HTTPS `careers.roblox.com/jobs/{numeric_id}` links,
  `boards.greenhouse.io/{board}/jobs/{id}` and
  `job-boards.greenhouse.io/{board}/jobs/{id}` use Greenhouse's public Job Board API.
  `jobs.lever.co/{site}/{uuid}` and `jobs.eu.lever.co/{site}/{uuid}` use the matching
  global/EU Lever Postings API. MyCareersFuture job links
  (`[www.]mycareersfuture.gov.sg/job/[{category}/][{slug}-]{32-hex uuid}`) use the
  public `api.mycareersfuture.gov.sg/v2/jobs/{uuid}` job API. No extra keys are needed. API origins and path
  grammars are allowlisted; input cannot choose an arbitrary API host or path.
  Existing IP pinning, verified TLS, size/time limits and one timeout retry apply.
  Reject API redirects, malformed/mismatched jobs and unreadable/over-limit descriptions.
  Greenhouse identity is bound to the board and numeric ID; returned hosted URLs
  must match the board/job path, while provider-published custom employer URLs must
  be public HTTPS destinations and are never followed. Roblox retains its exact
  employer-host/path check. Lever requires the exact job ID and hosted URL host/path.
  Keep title and available metadata, Greenhouse description or Lever description,
  requirements/benefits lists, closing and salary-description sections.
  MyCareersFuture requires the exact UUID, a non-empty description and a returned
  MyCareersFuture HTTPS job URL ending in that UUID; it keeps company, region,
  employment type, position level, work arrangement, job category, minimum
  experience, salary range, skill tags and other requirements, and omits company,
  address and salary whenever the employer marked them hidden. Application
  forms/questions (including MyCareersFuture screening questions) are excluded. Preserve the input job URL and API provenance notice.
  No application submissions, paid research or LLM calls are made by these previews.
  Sources: [Greenhouse](https://docs.greenhouse.io/job-board.html),
  [Lever](https://github.com/lever/postings-api),
  [MyCareersFuture](https://www.mycareersfuture.gov.sg).
- HTTP errors distinguish authentication (401), rejected automated access (403),
  missing/expired links (404/410), request throttling (429) and upstream failures.
  A 403 does not claim sign-in is required. Recognisable HTML access verification,
  CAPTCHA and sign-in pages are rejected even with status 200. URL import errors
  offer direct paste/document actions while retaining existing drafts.
- Every job-link failure shows one plain message: "Oops! URL does not work, try
  pasting the job description or uploading it as a document!" Two exceptions: a
  page listing several jobs asks for a single listing or a pasted description, and
  a job that is no longer listed asks for a pasted description or document.
- JavaScript fallback: a successful HTML page with a short script
  shell or a JavaScript-required message may request one isolated Playwright Chromium
  render. Existing JobPosting data and ordinary static pages avoid the browser.
  Access restrictions, challenges, authentication and HTTP failures do not trigger
  rendering. The renderer revalidates destinations, including redirects and blocked
  job sites, and fulfils all supported browser GET requests through the existing
  public-IP-pinned fetcher. No browser cookies, Authorization or Set-Cookie headers
  are forwarded. Original CORS and content-security headers are retained.
  Service workers, WebSockets, submissions, frames and binary assets
  are blocked. A closed proxy and disabled browser DNS prevent direct HTTP egress.
  Limits: 64 resource reads (each with at most one timeout retry), 16 MiB total
  fetched data, 2 MiB per response/rendered HTML, at most three redirects per chain,
  one renderer per container (a second import waits for it until the shared 25-second import budget runs out).
  Missing browser binaries, unsupported dynamic requests or incomplete rendering
  return paste/upload fallback. Availability is best effort, including for Indeed.
  No model calls or persistent preview storage are added.
- HTML extraction prefers one JobPosting JSON-LD description, otherwise a
  description/main/article/body text preview with navigation/scripts excluded.
  Available JobPosting company, job location, work arrangement, employment type,
  industry, qualifications, skills and responsibilities are preserved as labelled text.
  This is best-effort text preparation, not semantic job/skill interpretation;
  users review completeness and remove unrelated content. A URL cannot guarantee
  a real job listing. Blocked/login/paywall/CAPTCHA or inaccessible content gets paste/upload fallback.
  JavaScript pages may use the bounded renderer above; access checks are preserved.
- Document: one file, 2 MiB; multipart total at most 2 MiB + 64 KiB. Limit fields,
  files, formats and actual content. The gateway allows a 3 MiB request body on the upload route. PDF: unencrypted, at most 100 pages; scanned/empty/partial pages are
  explained. DOCX: safe XML, at most 1,000 ZIP members and 32 MiB uncompressed;
  reject encrypted/macro documents, never extract archive members to disk or
  follow external relationships. TXT: UTF-8 (optional BOM), no binary controls.
- Import parsing runs in disposable child processes with a 20-second timeout; URL imports have a
  30-second worker timeout and a 35-second gateway read timeout to accommodate the
  bounded retry. Static/document workers retain Linux 256 MiB address-space and 12 CPU-second
  limits. The separate renderer uses a 12 CPU-second and 8 MiB per-file limit;
  Chromium's virtual address reservations preclude the static worker's address-space
  limit. The container bounds total memory at 768 MiB, processes/threads at 256 and
  temporary storage at 128 MiB. A container init reaps orphaned descendants. The renderer receives only PATH, private HOME/TMPDIR
  and the browser installation path; provider keys/session tokens are not inherited.
  Parent-owned temporary profiles are removed after the renderer process group and detached browser descendants
  are killed/reaped, including on timeout. Chromium runs as the existing non-root user
  with its sandbox enabled, all capabilities dropped and no-new-privileges retained.
  The version-pinned Playwright Docker seccomp profile permits namespace creation
  and namespace-local chroot. See [deployment notes](../../infrastructure/docker/README.md#career-url-preview-browser).

## Storage and Docker

The Career container is non-root, read-only, on the private `backend` and `database` networks and has
backend-only AI settings and a scoped MongoDB connection for J08/J09. Private `/tmp` is a bounded 128 MiB tmpfs with
0700 access for the service user. Multipart files use generated spool names and
are always closed by the form context on success/failure. No named upload volume
or original-file retention is introduced. Request/child buffers expire with the
request/process; cleanup after abrupt termination is handled by tmpfs/container
lifecycle. TMPDIR can be changed for direct service runs; keep it private.

## Structured review boundary — J02–J04

Before deleting Career data, Career writes a 24-hour barrier in
`account_erasures`. It stores only a domain-separated digest of the Profile
account ID and a UTC expiry with a TTL index. Workspace initialization and
operation insertion check the barrier before and after their first write.
A late write is removed even if MongoDB committed it but lost the reply.
The screening deadline of a resumed JD remains tied to its original operation.
The internal deletion route cancels local operations. A worker polling an
operation erased elsewhere discards its cached copy and returns 404.

JD extraction requires a current lease for the same owner, input key and source
hash before creating a review. Account deletion revokes that lease before
clearing drafts. If another input takes over, cleanup removes only the new,
unchanged draft, including when MongoDB committed the insert but the caller
lost its acknowledgement. Replayed reviews and published goals survive that
cleanup. Activation checks the lease and original target revision again before
writing. The first goal from a JD requires its original draft to still exist.

Explicit JD extraction now saves a structured review with metadata, skills,
non-skill conditions and provenance in one effective goal content object. The shared chat
loads that owner-checked review by ID/version; it does not accept raw JD text or
client-authored context. Supporting summaries and labelled inferences remain
permitted. Saved review editing, reclassification and confirmation follow
[ANALYSIS_CONTRACTS.md](ANALYSIS_CONTRACTS.md). Preview parsing still makes no AI
calls or database writes. Sources remain transient, and reload restores only
structured information. J05 importance review and J10 advisory exploration skills use this same review
boundary. J12/J13 research orchestration, versioned storage and review UI are
implemented with model and OpenAI web search adapters and an injectable synthetic test boundary. Unconfigured or unavailable acquisition preserves previous goal/research state.
The separate Assessment and Roadmap services now own comparison and user-directed planning; Career only supplies versioned inputs and tells Assessment when they change (see the [README](README.md#assessment-producer-handoff--g01-integration)). See their service specifications.

JD extraction sends validation feedback for one model repair. On the final response, Career keeps the first valid skill for each name and category and drops skills with invalid origin or priority combinations. If those checks leave no usable skills, the extraction fails.

## One goal per account

Each account owns at most one goal document (`record_type: 'goal'`, unique per `user_id`), saved without expiry. Every change — a JD upload, a discovery result, a chosen direction, a review save or a chat edit — is merged into that document under a version check (`app/domain/goal_changes.py`, `GoalStore.persist_target`); drafts (JD reviews, exploration contexts) are deleted once merged. The goal keeps its `_id` until the user deletes it; a goal set afterwards gets a new `_id`.

- `version` rises on every saved user change.
- `target_revision` rises only on a whole-goal change: a different role, company, field, seniority, employment type or target type, any JD upload (even identical text) or a different discovery direction. Everything else is a refinement.
- Each skill has its own `version`, matched across changes by item ID, then canonical skill, then name; it rises only when that skill's user-editable content changes. Added skills start at 1.
- `changes` records each change request: the goal version and target revision, the kind (`new_target`, `refinement`, `research`, `migration`), the source, the goal fields changed and each skill added, edited or removed with its version before and after. The newest 200 entries (within a 192 KiB budget) are kept.

The workspace keeps a completed report for the same target revision, company, role, field, location and seniority. Summary, skill and requirement edits reuse the attached report. A location change refreshes that report without spending a new goal. Discovery goals with no attached report stay ready on refinement. The shared research cache and new attachments still require the full context, including the job details for Opportunity Intelligence. A refinement during an active research run restarts it.

The free-plan monthly allowance counts only whole-goal changes. Refinements are unlimited. Startup migrates existing data once. Each account keeps its selected goal (target revision 1, every skill at version 1, one `migration` change) and the unselected goals it replaced are deleted.

## Canonical confirmation for CV review

The canonical goal stays the single active Career authority. Its automatic save is separate from an explicit CV-review acknowledgement. Confirmation stores the exact goal ID/version, selection version, projection hash and a hash of the user-confirmable goal content (excluding the change log and research-written skill fields) in `career_state`, with acknowledgement time and bounded idempotency receipts. It does not duplicate goal content or advance goal/selection versions. Current and pinned context reads revalidate all identities, including edits before pointer updates. Stale confirmation requires user review again; earlier source-bound CV answers remain saved.

Projection preserves all bounded goal skills/requirements, their provenance and AND/OR groups. Qualification conditions may support neutral education clarification. Other categories remain generic requirements with conservative exact-description relevance; the service does not infer eligibility/location from unrelated CV text. Unknown values stay unknown. See the [Career README](README.md#explicit-cv-clarification-context--c-series-integration) for endpoints and the generated contract for exact schemas.

CV context is read through its owner-authenticated API. The Career projection has a 512 KiB streaming/document admission bound, preserves complete evidence within that bound and rejects oversize clearly without truncation. It preserves source IDs and evidence while leaving CV's own skill-level ratings out of the Career comparison.

## Role competence targets

Career prepares each skill's `competence_target` (level, the `tier` it was weighed with, basis, a short explanation, public source URLs and, when research rated it, `employer_demand`, up to two `reported_examples` with their source URL, and `rating_reason`) on the same 1–10 competence scale as CV. The interview research request asks the model to rate up to 20 skills, excluding user declarations. It returns a tier (`core`, `supporting` or `peripheral`), its reason (`rationale`) and finding references alongside the findings. Career takes `employer_demand` from the saved employer context and resolves up to two cited findings into `reported_examples`, dropping unknown references. It saves these ratings in `intelligence.skill_levels`. The model never picks the level. No CV, private chat or full JD text enters the request.

Before it picks a tier, research writes what the job expects of each skill: a concise, role-specific `depth` (at most 300 characters, in the understanding scale's terms of explaining concepts, weighing trade-offs, handling edge cases or knowing internals) and two distinct named `examples` (at most 80 characters each). The parser keeps the first two examples in model order. Saved expectations can hold two to five examples. The tier then follows from that expectation. The request sends at most 20 skills, required first, then preferred, then the rest, each with up to four of its learning-item names as hints; learning reasons, evidence and JD text are never sent. An example that cites an accepted fact keeps that finding; the others have none. A finished run writes each expectation into the goal skill of the same name as `expectation` (`depth`, `examples` with the cited finding's first source URL or null, `research_id`, `written_at`), only while the goal still has the researched `target_revision`. Only a skill whose expectation changed gets a new skill `version`, the goal `version` stays, and one `research` entry joins the change log; the write is a compare-and-swap on the goal version and stored skills with one retry. User edits never count or change an expectation, a refinement keeps the stored one, a new target drops it, and the CV confirmation stamp ignores it. The expectation sets the depth the roadmap aims for.

Career estimates the skill's level locally in `app/domain/competence.py`. A change to the target never changes the candidate's evidence or measured level. No additional model request is made.

For a specific job, the skill's duty-based `centrality` takes precedence over the research tier. Research fills in a missing tier. When the tiers differ, the explanation and `rating_reason` say the tier follows the job description's duties. Career exploration uses the higher tier. A skill with neither tier defaults to supporting. A required peripheral skill moves to supporting unless its `priority_origin` is `generated_guidance`. Priority has no other effect on the level or `importance_points`.

The role and tier give a starting estimate on the shared understanding scale.

| Role band | Peripheral | Supporting | Core |
| --- | ---: | ---: | ---: |
| Internship, entry or unknown | 4 | 5 | 7 |
| Mid-level | 5 | 6 | 8 |
| Senior, lead, staff, manager, principal or director | 6 | 7 | 9 |

An explicit seniority field takes precedence, followed by internship employment and then the title. Junior and intern wording in a title takes precedence over a generic manager title. Research can fill an unknown employment type.

Career takes the strongest supported estimate below, always starting from the same role and tier. Multiple mentions, citations or overlapping indications of depth never add up to extra levels.

- **Understanding needed for the work.** A responsibility must directly link the full skill name to a demand such as “Weigh SQL trade-offs” or “Handle edge cases in SQL”. Otherwise Career checks the matching rating's `expectation.depth` in the linked completed or partial report. It recognises explicit requests to weigh trade-offs (6), handle edge cases (8) or explain internals (9). The strongest recognised demand can raise the starting estimate by at most two levels. For instance, an entry-level supporting skill starts at 5, reaches 6 for trade-offs and reaches 7 for edge cases. Unrecognised wording leaves the estimate unchanged. The stored goal expectation, free-form evidence, context, rationale and example count do not supply extra ratings.
- **Skill-specific experience.** The requested duration adds one level for 0–11 months, two for 12–36 months and three for 37 months or more. This estimate stops at 8 unless the starting estimate is already expert, when it can reach 10. General tenure requirements do not count.
- **Public mention.** When there is no rating or stated duration, a sourced whole-name mention can raise the estimate by one, up to 8. Only completed or partial categories with exact-scope, medium- or high-confidence findings qualify. Conflicting, inferred and explicitly negated mentions do not count. A tier and its own supporting findings never count separately.

JD extraction judges `centrality` from the work the summary, duties and learning objectives describe (a skill listed only as a requirement, or suggested only by the title, field or degree, is not core), and sets `required_proficiency` only from level wording in a requirement, never from duties or learning objectives. For employer-origin skills, `required_proficiency` is the only stated bound; Career reads no proficiency from evidence or context wording. Expert, advanced and intermediate set floors of 9, 7 and 5 in every tier. Beginner caps only a skill that is peripheral before the required lift: at 3, or at 4 when lifted. A skill the duties use (supporting or core) keeps the role's level, and the explanation says the job description asks only for basic understanding to apply but the duties rely on or regularly use the skill. Ratings saved before tiers count as supporting until the next full research run.

`importance_points`, a skill's share of its display group, comes from the tier: core 3, supporting 2, peripheral 1. A calibrated read uses the tier in `competence_target.tier`; a skill without one uses its `centrality` (supporting when absent) with the required lift. Inbound values are discarded.

Basis is `job_description` when a stated bound changes the level, `research` when the target cites public research, and `inferred` otherwise. The explanation gives any proficiency or tier note first, followed by the depth that affected the estimate, the research rationale when rated and the role factors. The separate `rating_reason` preserves the research rationale and any proficiency or tier note.

Saving reuses a skill's target only when its wording, origin, priority, centrality, proficiency, experience, applicable duty depth and the goal's role, seniority and employment type are unchanged. Current goal, workspace and Assessment reads recalculate from the current goal and linked research. A rating stays tied to the skill name after the research cache expires. A replacement report without a matching rating cannot inherit depth from an earlier goal expectation. Priority or experience changes still affect the target while the saved rating stays in use. Assessment pins goal and research versions for the comparison.

### Sub-skills

Each goal skill carries `sub_skills` (default `[]`, at most 8). A sub-skill is a concept someone can explain or a technique they can demonstrate in the role. In JD extraction, role guidance, discovery recommendations, and chat skill edits, the Career model supplies each sub-skill's `name` and `importance` (`essential`, `important`, or `supporting`). The prompt asks for two to eight sub-skills for a broad skill and none for an atomic one, covering what a practitioner uses to do the role's duties with the skill (concepts, techniques and, where it applies, how the work is tested or evaluated), including widely used ones the JD does not name; JD extraction puts an inferred foundation of a listed skill in that skill's sub-skills rather than adding a new skill. Each concept appears once across goal skills and sub-skills. elo adds `item_id` (`sub-1`, `sub-2`, …, unique within the skill and stable while the name is unchanged), `canonical_skill_id` from the shared registry, and `competence_target`.

A sub-skill's target is its skill's target level minus 0, 1 or 2 for essential, important or supporting, never below 3 or the skill's own target when that is lower (`elo_shared.skill_tree.sub_skill_target`), with the skill's basis and a short plain explanation. It is recomputed whenever the skill's target is, including on every calibrated read.

A sub-skill whose normalised name or canonical skill repeats an earlier sub-skill, or names a goal skill itself, is dropped when the goal is prepared, keeping the first. Importance is agent-only: goal edits through the API cannot set or change it. A skill whose name is unchanged keeps its stored sub-skills and ids when other fields are edited; a renamed skill, and a skill the user adds, has none until the sub-skill fill writes them. A change in a skill's sub-skills versions the skill (`sub_skills` in the change log); recomputed sub-skill targets do not.

**Sub-skill fill.** Skills saved without sub-skills (goals saved before sub-skills existed, skills the user adds or renames, skills from paths that do not produce them) are filled by a background `sub_skill_fill` model pass on the same provider and model as JD extraction. It starts server-side after any goal save that leaves a skill with no sub-skills and when the current goal is read (`GET /goals/current` or the workspace), and needs no user action or endpoint. One pass runs per goal at a time (an in-process task plus a lease in `sub_skill_fills`), and a save during a pass queues one more pass.

A pass with fewer than 12 missing skills uses one request. Larger passes split the missing skills into balanced batches of up to 60, with at most two requests in flight per goal. Every batch includes the same goal context, which can increase input token usage. Career combines the answers in goal order for one write, so duplicate concepts resolve consistently. Only failed batches count towards retry limits. A stale goal revision reported during generation discards the pass.

Each request carries the role, field, company, location, seniority, summary and responsibilities (each cut to 300 characters), every goal skill with the sub-skills it already has, and each skill to fill in that batch with its category, priority, centrality, evidence and context (each cut to 300 characters), referred to by position. The answer is `skills` with one `{ref, sub_skills}` entry per skill to fill, each sub-skill only `name` and `importance`, under the same rules as extraction (2–8 for a broad skill, none for an atomic one, one name per concept). An answer that does not cover exactly the requested skills, or breaks the schema, is repaired once with the validation feedback; a second failure counts as a failed attempt.

The write is a compare-and-swap onto the latest goal, retried up to three times. For each skill the answer is applied only if the skill still has no sub-skills and still has the version the model saw; sub-skills that repeat a name or canonical skill used anywhere in the goal are dropped, so existing sub-skills and every user edit are kept. The skill gets a new version, numbered sub-skills and targets as for extraction, and one change-log entry (kind and source `research`, `sub_skills` in the skill's fields). The goal `version` and `target_revision` stay, Assessment is told its inputs changed, and the CV confirmation stamp ignores sub-skills. A goal that vanished or keeps changing writes nothing and leaves the skills eligible.

`sub_skill_fills` keeps one record per goal: the lease and, per skill item and version, the attempt. A skill the model answered for, with or without sub-skills, is `done` for that version and is not asked again; a later edit that versions the skill makes it eligible again. A provider or validation failure records `failed`; the skill is retried after 1 and then 5 minutes, for at most three attempts per skill version. After the final failure, the workspace and its progress response list the skill under `unretrieved` as part of the Skills breakdown section. A disabled provider or a goal edited during the model call records nothing. The record is deleted with the goal.

`learning_items` and `expectation` stay on the skill but are formed from its sub-skills, essential first: the extraction prompt builds learning items from them, and the skill rating request lists each skill's sub-skills with their importance so depth and examples weigh essential ones most.

The canonical `GET /goals/current`, workspace and Assessment handoff reads use the
same calibrated target projection. Reading the current goal cannot disagree with
its workspace simply because public research enriched its displayed target.
