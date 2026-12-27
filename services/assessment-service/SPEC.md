# Assessment — G01–G07

Provider configuration: the service now reads its own `*_LLM_BASE_URL`,
`*_LLM_MODEL`, `*_LLM_API_KEY` and `*_LLM_ALLOW_HTTP`. HTTPS is required outside
explicit development HTTP mode for synthetic fixture providers. Providers receive
JSON Output plus the schema in the prompt; all responses still undergo the existing
Pydantic and domain checks. Model calls have no read timeout (15-second connect timeout) and make at most two attempts, whether the first fails on the connection or on its output.


## Scope and authority

Implements Epic G's shared comparison as a separately deployed FastAPI service, per the user's 30 October 2026 architecture decision. This supersedes earlier Career-owned future assessment boundaries. Career continues to own goals, JD dates and public research; CV owns evidence/corrections; Profile owns manual declarations. Assessment owns its MongoDB `skill_gap_analyses` and operational `workspaces`. Stored evidence is an immutable captured input, never a second editable capability authority.

The new pipeline uses `assessment-v1`; Career's older `analysis-v1` contracts/repository remain compatibility code and do not publish new runtime assessments. No existing collection is automatically moved, renamed or deleted. Existing Career-stored historical analysis data, if any, stays with its original service until a separately reviewed migration is needed.

## Inputs and identity

The owner must have a generated Career goal containing at least one skill/condition, and either a selected ready CV or saved Profile declarations when no CV is selected. Read-only GETs do not create assessments. Missing optional proficiency, skipped clarification and missing planning preferences do not block comparison. Pending/failed factual interpretation or CV reconciliation does block source admission; it is not capability uncertainty.

Career exports `/api/v1/career/assessment-input`, containing its exact current goal/selection and current owner-linked research. CV exports `/{id}/assessment-input`, reusing its versioned capability snapshot and rejecting unfinished interpretations. Unlike CV's target-confirmed clarification envelope, this source export does not acknowledge a goal for factual clarification. Assessment separately binds and revalidates the full Career target; no confirmation stamp is silently created.

Capture CV/version/extraction/effective/selection revisions, declarations revision, Profile version, goal/version/selection, research/version/coverage and registry version. Recheck before publication and on current reads. Elapsed time never makes a result stale: research coverage comes from the saved research content, not its expiry, and no comparison date is pinned. This is API-based revalidation, not a cross-service transaction. History stays immutable; changed sources mark the current comparison and consuming roadmap stale.

`GET /dashboard-source` reads the account's saved result and the current input vector without launching or resuming pending model work. It reports current, stale, missing, not-ready, unavailable or conflicting input states and retains the saved result when input sources cannot be checked. A changed Assessment workspace during capture returns a conflict rather than combining versions. The version and source vector support bounded consumer rechecks; they do not constitute a cross-service atomic snapshot. Its workspace update time and result creation time come from the saved records, not the read time.

All producers expose additive `canonical_skill_id` plus `skill_registry_version` from `packages/elo-shared`. Original `skill_id` keys remain intact for saved clarification/attachment compatibility. The shared registry resolves explicit unambiguous aliases independently of superficial category labels. Unknown identities stay null. Contextual LLM matching is recorded as semantic relevance with a reason; it cannot publish new registry identities or change source records.

## Comparison

Bounded batches of at most eight requirements use schema-constrained LLM interpretation. Every active requirement has one result, with required capability/proficiency/duration/qualification components. Each component retains source references and its explanation. Missing/contradictory evidence remains uncertain. Known shortfall requires an exact explicit limitation quote; basic-use-only evidence is not proof of inability at an advanced level. Supported proficiency/duration/independence requires an exact supporting declaration. Source-linked skill claims preserve attribution/assistance; whole project/experience context cannot bypass those claims. Structural/quotation validation does not independently prove semantic entailment.

Python combines components and flat source-defined AND/OR groups. AND requires all conditions for full support; an established unmet mandatory condition remains visible beside unknowns. One supported permitted OR route satisfies the group. OR shortfall requires every route to be established insufficient. Per-component facts remain available. Nested clauses not represented by the producer's group contract must remain explicitly unresolved rather than guessed.

Priorities include only established trainable shortfall components, with source importance and stable identity ties; unused routes in a supported OR group are excluded. LLM recommendations are suggestions, not new employer requirements. Constraint outcomes remain separate. This release does not implement inferred prerequisite learning graphs or automatic roadmap generation from every gap.

Current Opportunity reports are read from their interview category; archived `InterviewSkill` records remain supported. Preparation topics/questions/difficulty inform interview advice, not mandatory JD criteria. Fresh valid empty findings differ from absent/failed/stale/partial research. The caller explicitly sets `allow_partial=true` to accept a labelled partial comparison when research is unavailable. Private CV data never enters public research stores.

## Durability and limits

Each accepted command has UUID mutation identity and expected workspace revision. Persist before model work; a per-owner leased CAS workspace fences replicas. Completed batch outputs and their captured inputs checkpoint durably, so quota/provider retries retain completed comparisons. Each requirement batch sends a compacted copy of the evidence: every evidence ref is kept, fields used only by local validation (provenance, excerpt lists) are dropped, and long texts are shortened step by step until the request fits a 124 KB budget. Model requests are capped at the shared 300 KB default. Validation and quotes are always checked against the full records. Model requests use a configured OpenAI-compatible endpoint (OpenRouter HTTPS by default), service-scoped model/key settings, schema validation and one schema retry. When a batch leaves out a component the requirement needs (capability, proficiency, duration or qualification), that component is recorded as `uncertain` (not judged) instead of failing the evaluation; it can neither support the requirement nor prove a shortfall. Other rejected output gets one repair with feedback naming the requirement ref, component and fix; a component the repair still gets wrong is recorded as `uncertain`. Provider quota errors expose safe retry delay; provider failures cannot become successful uncertainty.

A worker has no time limit and renews its 120-second lease while it runs. Retry resumes completed batches while the captured inputs are unchanged; if the CV, goal, research or profile changed since the failure, it starts a new operation for the latest inputs. Inputs changing during a run still fail it (`inputs_changed`). Restart recovery occurs when an authenticated GET reconnects after a lease expires; no bearer is persisted. Revocable sessions and exact source revisions are checked before publishing. Immutable result insertion precedes pointer CAS; an interrupted pointer update recovers the same request-bound result, and older writers cannot replace newer pointers.

Limits: 1 MiB upstream response, 120,000 UTF-8 bytes/model context, 512 KiB model response, 64 KiB request body, 4 MiB retained workspace and 1,000 mutation receipts. Excess is explicit; sources are not silently truncated. Private reads/errors use no-store; prompts, response prose, tokens and evidence are not logged. Authentication/ownership is enforced in the backend. Three concurrent executions per process; one active operation per owner.

### Evidence-validation correction

Attribute and limitation quotes must occur verbatim in a cited record's text or
in one of its `review_facts[].evidence[].quote` entries. A review summary cannot
substitute for a quotation. Only supported or partial facts can support an
attribute, and team, observed or denied work cannot establish personal capability.
Explicit limitations may also be quoted from negative answers on the cited record.

Requirement batches use a private response schema that enumerates the exact
evidence keys and requirement references in the captured batch. Nested source IDs
cannot pass schema validation as evidence references; an empty evidence set allows
only an empty reference list. The shared model adapter's bounded schema repairs
handle invalid references before domain validation. Public contracts and saved
source references are unchanged.

Each assessment batch allows one correction after an `assessment_output` evidence
validation failure. The model receives the unchanged requirements and evidence,
its rejected output and fixed local validation guidance. An unknown evidence
reference names the requirement, component and exact rejected references in
that guidance only; the user-facing error stays generic. Repeated references within one component count once. If the corrected batch
still breaks a component rule, each such component is saved as `uncertain`:
unknown references are dropped and its quotes cleared, a canonical mapping no
cited record backs becomes `semantic` (or `unresolved` without references), and
the rest of the batch is kept. An omitted requirement is listed in `unretrieved`. A run without any usable
requirement comparisons fails. A supported capability, proficiency,
duration or independence component needs at least one cited record whose
attribution is not `unknown` and whose support is not uncertain; the prompt states
this rule. Provider, authentication and
quota failures bypass this correction. Existing schema-level retries remain separate.

## Remaining boundaries

G05 factual corrections use the existing CV/Profile review entry points; adviser chat itself does not mutate capability evidence. Inferred dependency ranking, result-specific roadmap notifications and migration of any old Career analysis records remain unimplemented. Tests establish contracts/workflow with synthetic models, not live-model quality.

## Phase 2 comparison sources and reserved scoring fields

Comparison can run independently of Roadmap using the existing versioned command.
When no CV is selected, saved Profile capability declarations (including published
manual intake) are sufficient. Draft intake is excluded. Only declarations that belong to
the selected CV count: standalone ones, plus (through CV's export) those attached to that CV;
declarations attached to another CV are left out. A selected pending/failed
CV still blocks admission; it never silently falls back to manual evidence.
`inputs.source_mode` distinguishes `cv_and_profile` from `profile_only`. CV identity,
extraction and effective versions are nullable in the latter; selection, declarations,
Profile, goal and research revisions still participate in staleness/publication checks.
Historical input vectors without source_mode remain readable with the CV default.

Each outcome reserves nullable `relevance`, `competence_score` (0–10), `required_score` (0–10, the role's stated level on the same scale, null when no level is stated),
`score_explanation` and `scoring_rubric_version`, plus `score_status`.
The `evidence-role-v6` rubric below defines these planning estimates.
Historical results remain immutable and retain their earlier rubric identifier.

## Per-skill profile evaluation

After every requirement batch is checkpointed, the worker asks the model to judge
each distinct profile skill that has no reusable saved judgement (see below). Skills are merged by registry identity, else by name,
across reviewed CV skill claims and Profile declarations. CV section entries,
including those under Skills, provide context for their claims. Only scoped claims
and declarations count as sources when judging or reusing a skill. The model reads each
skill's scoped sources: attribution, assistance, application level, review answers
and the experience they came from. It also reads the goal's job-skill requirements
with their priority, stated level and comparison status. Skills go in batches of at
most 15. The result's `skill_profile` (`rubric_version: evidence-role-v6`) holds,
per skill:

- `category`: one of the shared display categories (`elo_shared.skill_groups.GROUP_NAMES`).
- `subcategory`: an optional short label, such as Languages, Frameworks or Tools.
- `relevance`: `high`, `medium`, `low` or `none` for the goal.
- `competence_score` is the person's level on the 1–10 scale and accepts decimals.
  `required_score` is the whole-number role target.
- `explanation`: a short user-facing explanation.
- `evidence_refs` and `requirement_refs`: what the judgement relied on.
- `sub_skill_refs`: the goal sub-skills (`<requirement ref>/<item_id>`) this skill is the same
  skill as, judged by meaning rather than exact name (a CV skill "Python functions" is the
  sub-skill Functions of Python). At most one per requirement. Judgements saved before
  sub-skills read as `[]`.

Each private scoring and linking schema restricts skill keys and references to
those supplied in that batch. Local validation requires one judgement per skill. Evidence references must come
from that skill's own sources, and requirement and sub-skill references from the goal. Two
sub-skills of one requirement are rejected; a sub-skill reference also links its requirement. A
competence score needs a cited source. Team, observed and denied sources cannot
support personal competence. Unclear attribution can inform a level estimate but
cannot establish a capability match. `required_score` is absent when relevance is
`none`. A domain rejection gets one correction with feedback covering all invalid
skills. If the correction or the model adapter's schema retry still contains invalid
entries, only valid, unique judgements survive. Rejected goal links keep the
existing level and only references that remain in the goal. An incomplete profile
is `partial`, or `failed` if no skill was evaluated. Targeted re-evaluations require
the full requested set to pass before saving. Diagnostics contain fixed rule codes,
with no prompts, evidence or model prose. The requirement comparison is still published.
A model call that fails without usable output leaves its batch out.
A profile with no skills is `empty` and makes no
model call. A requirement batch whose output still fails validation after its repair
keeps its valid outcomes and drops the requirements it left out; a requirement batch
whose model call still fails is dropped. The run only fails when no requirement could
be compared. The result's `unretrieved` lists what was left out (goal skills not
compared, Skills Profile skills not scored) so the page can explain it once the run
finishes. Quota waits and other non-model failures end the operation, and a retry resumes
from the checkpointed requirement, skill and link batches. Results saved before this
step have no `skill_profile`. These are planning estimates, not tested mastery.

### Reusing saved skill levels

A skill's level is judged once and kept until its own evidence changes. Each skill's
sources are fingerprinted by content (the record and the CV item it came from), not by
ref, because CV claim refs are positional and shift when a CV is refined. The saved side
is fingerprinted from the saved result's own `evidence`, so results saved before this
rule reuse too. A saved judgement is kept, with no model call, when the fingerprints and
`RUBRIC_VERSION` match and the saved profile is `evaluated` or `partial`. Its
`evidence_refs` are moved to the current refs of the same content; a cited source that
no longer exists sends the skill back to the model. New skills, changed skills and every
skill of a `failed` profile or an older rubric are judged in `SkillBatch` batches
during the scoring task.

When the goal's job skills (refs, names, priorities, categories, targets, expectations,
stated proficiency or duration, sub-skill refs and names), role or target type differ from the saved result, or the
saved profile was `partial`, kept skills get a links-only pass in batches of at most 15
during the linking task. It returns `relevance`, `requirement_refs` and `sub_skill_refs` per skill, validated like
a full judgement and corrected once; `required_score` is derived from the linked
requirements as for a full judgement. It never changes a level. Each rejected link
keeps only its still-valid saved references and marks the profile `partial`. With an unchanged
goal, kept skills keep their saved links. The plan of kept judgements is checkpointed with
the operation, so a retry resumes the same plan. `POST /skills/reevaluate` saves the
current evidence with the new judgement and removes that skill from the missing-score
notice. The next evaluation keeps that judgement until the skill's evidence changes again.

An older result that scores a Skills section entry directly or includes a skill
derived solely from that entry needs a new evaluation. When resuming an older
operation with these entries, Assessment retains completed requirement comparisons
and rebuilds the skill batches because their positional keys may have changed.

### Skills Helper chat

`POST /skills/chat` (`name`, optional `canonical_skill_id`, `message`) checks the new message
for explicit content and requests for legal advice immediately after authentication. A block
or a Decisions refusal returns a fixed reply with null `evidence` without running the chat
model or saving either turn. Questions about legal careers remain in scope.
Assessment returns `saved: true` after storing an allowed exchange. Only confirmed exchanges
are copied into Pip history. Pending, failed and blocked exchanges stay out of later history
updates, including when the panel closes.

Decisions uses `ASSESSMENT_DECISIONS_MODEL` (default `gpt-6-luna`), `ASSESSMENT_DECISIONS_BASE_URL`
(default `https://api.openai.com/v1`) and `ASSESSMENT_DECISIONS_TIMEOUT_SECONDS` (default 5,
integer from 1 to 15). A blank `ASSESSMENT_DECISIONS_API_KEY` reuses `ASSESSMENT_LLM_API_KEY`
only when both URLs point to OpenAI v1. Missing credentials, provider errors and malformed
answers trigger the shared local checks.

For allowed messages, the model reads the newest saved turns of that skill's
conversation (at most 19, plus the new message) and the saved evaluation: the role, that skill's judgement (null when it
was never judged, such as a goal skill with no evidence), its sources without refs and
marked `cited` when the judgement relied on them, and the goal requirements the
judgement links to (by name when there is no judgement). It explains the level against
the understanding scale and never sets a score. `evidence` is a faithful first-person
restatement of new experience or a concept the person explained, or null. The optional target_names list identifies up to 12 skills. Each suggestion retains one mutation ID per target in evidence_targets. The chat checks the owner's current Profile declarations and contributions before describing a target as confirmed. On reload, the person can resume unfinished targets without resubmitting the chat. The route never changes the evaluation. The client saves
`evidence` as a declaration and calls `POST /skills/reevaluate`.
Generating a reply needs a configured model (`503 model_unavailable`) and a
finished evaluation (`409 evaluation_required`).

Conversations are saved per account and skill (registry identity, else the case-folded
name) in `skill_chats`, keeping the newest 40 turns. A generated reply saves the person's message
and Pip's reply (role `elo`) together; a failed model call saves nothing. A successful
`POST /skills/reevaluate` adds a Pip turn (role `elo`) with the explanation and the level `before`
and `after`. `GET /skills/chat` (`name`, optional `canonical_skill_id`) returns the saved
turns oldest first, each with `role`, `text`, `evidence`, `level` and `created_at`.
Development reset deletes them with the rest of the account's data.

## Manual evaluation and goal-skill competence

The owner requests a new evaluation or retries a failed request with
`POST /api/v1/assessments`. An accepted pending evaluation can resume via
`GET /current` or `GET /operation`, including operations saved with the older
`automatic_assessment` kind. `GET /snapshot`, `GET /context` and `GET /dashboard-source`
read without starting or resuming work. The internal input-change route still
acknowledges legacy Career, CV and Profile notifications with its existing response
and performs no work.

`GET /current` reports `updating` while an accepted operation is pending or running.
`blocked_by` reports setup conditions or retry status for a needed evaluation.
Possible values include `sources_unavailable`, `inputs_missing`, `cv_review_required`,
`research_pending`, `model_unavailable`, `model_quota` and `retry_required`.
It is null when a needed evaluation is ready to request. Quota expiry allows the next explicit request.
A new request may opt into comparing the job requirements while interview research
is incomplete with `allow_partial: true`.

The status check considers the current and legacy input hashes and whether the saved
skill profile uses the current rubric. It ignores edits limited to declared skills
and education when deciding whether a full evaluation is needed.

`POST /skills/reevaluate` writes a `skill_refresh` claim (`name`, `token`, `until`
180 seconds ahead, renewed while the request runs) with a version check. A concurrent
skill refresh receives `409 skill_refresh_pending` while the claim is unexpired.
`GET /current` reports `skill_refreshing: true` and no `blocked_by` during the claim.
Saving the refreshed judgement clears the claim. A failure clears it best-effort,
and an expired claim is ignored. Only `evidence_changed` and `date_changed` may
separate the saved result from the current inputs, and only the person's own declared
evidence may have changed (`409 full_evaluation_required` otherwise). A refresh folds
every pending declared-evidence change into the saved result and judges the requested skills.

The task checklist is ordered by evidence capture, requirement comparison, skill
scoring and skill linking. Requirement comparison has one subtask per requirement,
and scoring and linking have one per skill, each labelled by name; items judged in
the same model batch change status together. While Career Goal
research is pending, the evidence task shows the dependency. A model repair
keeps its task running and shows that the response is being refined.

When the saved evaluation is current and complete, a run reuses it. Without requirement
changes, it saves the same judgements stamped with the new inputs as a new result, with no
model call. With up to eight added or edited goal requirements, it compares only those, as
`POST /requirements/refresh` does. Otherwise it runs the full comparison, reusing unchanged
skill judgements.

After a new result becomes current, and after `POST /requirements/refresh`, Assessment
deletes the owner's older results unless they are current, referenced by a saved or running
roadmap assessment (`evaluation_id`), or newer than the current one. A pruning failure is
logged and never fails the evaluation.

`GET /context` reports the setup state:

- `ready` and `issues` (each with `source` `career` or `cv` and an `href`): whether a
  goal and a skills source exist;
- `cv_reviewed`: the selected CV's review covers its current effective version (true
  when there is no CV and saved declarations exist);
- `research_pending`: goal research is still pending or processing;
- `model_available`.

`cv_reviewed` and `research_pending` are null until both sources exist. Skill levels are judged only from a reviewed CV: the command and its worker
refuse a selected CV whose review is unfinished with `409 cv_review_required`. Profile-only
evaluations without a CV count as reviewed. Each result is saved immutably in
`skill_gap_analyses` until it is pruned. Roadmap reads it through `GET /current` and plans from its
`job_skill_gaps`.

Career supplies a whole-number `competence_target` for each job skill, with its
basis, explanation, and source URLs. Assessment uses that target when available.
Without it, Assessment uses level 7 for an advanced requirement and level 5 for
other requirements.

Both requirement and profile skill judgements use the shared 1–10 understanding
scale. A clear explanation of concepts supports a level at any tenure. The model
can raise or lower a score based on the user's explanation. Experience provides
context when evidence is limited. Unexplained project or experience claims can
support up to level 6. A bare skill mention can support up to level 3.
Self-ratings do not set the skill level.

Outcomes store `demonstrated_score` (the evidence level), `required_score` (the role
target), `score_confidence`, and role-relative `competence_score`:
`min(10, floor(100 × demonstrated / required) / 10)`. Level 5 against target 8 is
6.2/10. Only actually meeting/exceeding the role target
reaches 10/10. Profile skill scores remain absolute evidence levels, not this ratio.

A goal skill uses the weighted average of rated Skills Profile skills that share
its identity, match a listed learning item, or have an Evaluation link to it.
An exact match has weight 2. Other matches have weight 1. Each skill contributes
once. If no linked skill has a rating, the goal skill uses its direct evidence
estimate. The average supplies the demonstrated level and the role target
supplies the denominator for the progress score.

### Sub-skills

Career may break a goal skill into up to eight leaf `sub_skills`, each with an importance
(`essential`, `important`, `supporting`) and a whole-number target (Career's
`competence_target.level`, else the skill target minus 0, 1 or 2 by importance, never below 3 or the skill target when lower).
Assessment refs them `<requirement ref>/<item_id>`. A sub-skill's weight in its skill is
3, 2 or 1 points by importance, divided by the skill's total. Each job-skill outcome carries
`importance_points` (its weight in its display group: Career's value from the goal snapshot,
by tier core 3, supporting 2, peripheral 1; a snapshot without a whole number from 1 to 3
falls back to the goal priority, required 3, preferred 2, otherwise 1; model output never
sets it)
and `sub_skills` (empty without them), each with `weight`, `required_score`,
`demonstrated_score` (the highest level of the Skills Profile skills matched to it, null
when none), `gap_priority` (weight × missing levels) and those `profile_skills`. A profile
skill matches a sub-skill with the same registry identity, else the one its judgement
links in `sub_skill_refs`; it matches at most one sub-skill per goal skill.

With at least one rated sub-skill, the goal skill's demonstrated level is the
importance-weighted average of its sub-skill levels, unrated ones counting 0, and its
target is the weighted average of their targets. Without a rated sub-skill, the goal skill
keeps the linked-skill average above. Goal skills without sub-skills are unchanged.

A single-skill review recalculates the goal levels from the updated Skills
Profile in the same workspace write. Earlier Evaluations use the same
calculation in live views. Their historical snapshots keep the levels they
originally published. Live goal levels use the same weights after applying
practice points to the rated contributors. Points earned directly for a goal
skill apply once. Points earned for a sub-skill (by name or registry identity) raise it
when none of its matched profile skills already carries them; a goal skill that rolls up
from its sub-skills rolls up again from the practised levels. Otherwise practised
sub-skills replace the goal skill's level only once their roll-up passes it.

The input hash includes the scoring rubric version. A rubric change makes earlier
comparisons stale and starts a new evaluation. The Career Goal page shows current
progress toward the whole-number role target.

## Current skill levels and Roadmap points

Ready `GET /context` responses include `skill_levels`, `practice_digest` and `practice_roadmap_version`. Each
level shows the assessed level, points from completed tasks, and guidance for
reaching the next whole level. The current level is capped at 10. A skill
with points and no assessed level starts at 1 before points are added.

Roadmap sends owner-scoped point totals through
`POST /internal/v1/assessments/skill-practice`. Assessment checks the previous
digest and requires a newer Roadmap workspace version before replacing the totals.
Replaying the same version and digest is safe. Unversioned writes work only until
the first versioned projection. Historical comparison reads keep their saved
scores. Points apply to live views and do not change comparison freshness.

## Saved evaluation freshness and level reuse

`GET /context`, `/current` and `/dashboard-source` expose a derived `evaluation` object:
`freshness` (`missing`, `current`, `outdated`, `unavailable`), `processing` (`idle`,
`evaluating`, `failed`), `completeness` (`complete`, `partial`, or null before a result),
`evaluated_at` and fixed reason codes. Freshness is calculated against current owner-scoped
sources, never persisted as an authoritative flag. Outdated results remain readable and may
coexist with a running replacement. An unavailable source cannot establish freshness.

The input vector includes `evidence_hash` over the full admissible evidence, including
reviewed status and CV skill-level overlays. A rating or review change therefore invalidates
an earlier evaluation even if extracted text and effective evidence versions did not change.
When the only evidence that changed is the person's own declarations or education, the
saved result keeps its `evidence_hash`, `declarations_version` and `profile_version` for
freshness, and `/context` reports `input_hash`, `planning_hash` and `legacy_input_hash` from
those compared inputs; Pip's skill refresh judges such evidence one skill at a time.
CV selection/versions, declarations, profile, goal selection/versions, research coverage/versions,
skill registry and scoring rubric are also checked. Results lacking the
current skill profile/rubric are evaluated again. No saved result is rewritten.

Reason codes: `cv_changed` (CV selection or versions), `evidence_changed` (CV evidence
outside the person's own declarations and education), `date_changed` (only for results saved with a Singapore
as-of date, which new captures no longer pin), `goal_changed`, `research_changed`,
`registry_changed`, `inputs_not_ready` and `evaluation_update_required` (old rubric, failed
profile or other input drift). Clients use them to tell goal-driven from CV-driven updates.

Assessment reuses reviewed CV levels for goal comparisons and profile skill
judgements. A declaration that explains the skill can change the level.
The model still determines relevance and links to goal requirements. Assessment
checks source fingerprints during processing and before publication.


## Career goal refinements

Both direct and background requirement refreshes need a comparison for every added or edited
requirement. When a provider fails or omits a comparison, the refresh fails and keeps the
previous result and outstanding changes available for retry.

Assessment pins the goal ID, target revision and per-skill versions. Within the same target, comparison changes are reported as added, edited or removed requirements. A job skill whose live target level or sub-skill targets differ from the saved goal snapshot is reported as edited even when its pinned version is unchanged, so a recalibrated Career target refreshes only that requirement. The saved evaluation stays current when the remaining inputs still match. The planning hash stays stable through these refinements. The exact input hash changes on a skill revision, including expectations written by research.

`POST /requirements/refresh` checks the expected workspace version. It compares up to eight added or edited requirements in one batch, removes deleted requirements and retains other outcomes. Broader changes, and changed requirements with sub-skills the Skills Profile was not linked against, use the full evaluation operation. Each changed outcome retains the researched expectation supplied by Career. Results saved before target revisions were pinned use their original freshness rules.

## Roadmap assessment

The roadmap assessment turns the gaps of the saved Evaluation (the comparison above) into closing plans. Roadmap generation is its only caller, through private routes that the gateway never exposes. People see the plans only on the Roadmap page.

`POST /internal/v1/assessments/roadmap` takes `evaluation_id` and `evaluation_input_hash`. It returns `409 evaluation_changed` when they are not the owner's saved Evaluation, or when that Evaluation is outdated or has unapplied goal changes. When the latest saved assessment has the same input hash, it returns `200` with `status: ready`. Otherwise it starts or joins one background operation (`202`, `status: running`). The operation has its own workspace (`roadmap_assessment_workspaces`), separate from the Evaluation's, and a 300-second work limit. `GET /internal/v1/assessments/roadmap` returns `missing`, `running` with its stage, `ready` with the latest assessment, or `failed` with `error` (`code`, `detail`). A read also resumes a pending operation. A new request with the same inputs retries a failed operation from its checkpoint.

In development (`APP_ENV=development`), Roadmap's sample data sends `sample: true` and the plans come from the sample answers in `app/dev_sample.py` without a provider call. Outside development, `sample: true` returns `403 sample_unavailable`.

Gaps that get a plan:

- Job skills with relevance other than `none` whose demonstrated level is unknown or below the required level, whose match is not `supported`, or with a sub-skill below its target. They follow the Evaluation's `priorities`, then goal priority. The gap lists the sub-skills below their target, largest `gap_priority` first; the model writes the target summary and steps from them, weighted by importance and current level.
- Interview preparation: one plan per interview round, or one for the whole process when no round is known. Each plan uses every `interview_intelligence` finding the Evaluation captured, the Evaluation's interview preparation outcomes, and Career's interview-prep suggestions (`GET /api/v1/career/goals/{goal_id}/interview-prep` with the owner's bearer). All three are untrusted and optional. Without interview data, only job skills are planned.

The model writes plans in concurrent batches of at most four gaps. Each finished batch is checkpointed. For each plan, the service fills the baseline level (the Evaluation's demonstrated level) and the target level (the required level; none for interview preparation). The target summary comes from Career's researched expectation depth when present. Each plan has 1–6 steps, and each step has 1–8 specific tasks.

Code checks every plan:

- Step and task ids are unique.
- Job-skill levels never decrease, and the last step reaches the target. Interview steps have no level.
- `proves_example` names one of the skill's expectation examples, and at least one step proves an example when examples exist.
- An unknown baseline starts with a diagnostic step.
- A step's `sub_skill` is null or the exact name of one listed sub-skill. When sub-skills are listed, the one with the largest `gap_priority` has a step, and steps that cover sub-skills follow `gap_priority` order. Interview steps have none.

A plan that fails gets one repair call with the validation feedback. A plan that still fails, or whose model call still fails after its automatic retry, is left out, and the assessment is saved as `partial`.

Each plan carries the hash of its own inputs. The assessment hash covers the Evaluation id and input hash, and every plan's inputs and priority. On a rerun, a plan whose inputs are unchanged is copied from the latest saved assessment without a model call. Assessments are immutable documents in `roadmap_assessments`; reads return the owner's latest.
