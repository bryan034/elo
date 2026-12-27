# Assessment service

Compares the owner's effective CV/declarations and Career goal with relevant interview evidence. Owns private immutable Evaluations (`skill_gap_analyses`), roadmap assessments (`roadmap_assessments`) and each owner's last captured comparison inputs (`comparison_snapshots`) in its own database; other services are read through authenticated APIs.

## API by Jira story

| Stories | Available endpoints under `/api/v1/assessments` |
|---|---|
| G01 / SCRUM-169–171 | `GET /context` checks selected extracted inputs without model calls and reports the setup state (`cv_reviewed`, `research_pending`) behind the evaluate banner. With ready inputs, it also returns the owner's live skill levels and `practice_digest`. `POST` at the exact prefix (no trailing slash) starts or retries an evaluation with an idempotent request, refused with `409 cv_review_required` while the selected CV's review is unfinished. Saved skill levels are reused until a skill's own evidence changes. `GET /operation` resumes accepted pending work on an authenticated read. |
| G01–G04, G06–G07 | `GET /current` returns the saved comparison, Evaluation task checklist and freshness, and resumes a pending operation. `updating` reports an accepted pending or running evaluation. `skill_refreshing` reports an active skill refresh. `blocked_by` reports setup or retry status for a needed evaluation ([rules](SPEC.md#manual-evaluation-and-goal-skill-competence)). `GET /{id}` reads an owner-scoped Evaluation that is current or used by a roadmap assessment. Older results are deleted. |
| Fast first screen | `GET /snapshot` returns `{current, context, saved_at}` in the `/current` and `/context` shapes without calling other services. Each `/current` or `/context` read saves the inputs it captured (`comparison_snapshots`, one per owner; a failed save never fails the read); the snapshot combines them with the live saved evaluation, so freshness, the result and operation state follow evaluations that finished or started since. All fields are null before the first saved read. It never starts or resumes an evaluation and is not a basis for writes. |
| Goal refinements | `POST /requirements/refresh` saves a new result by comparing the changed goal requirements. The previous result is deleted unless a roadmap assessment uses it. |
| Skills Profile | `GET /skill-ratings` lists the levels (1–10) the person set for skills elo could not rate; `POST /skill-ratings` sets or clears one (`expected_version`, `name`, optional `canonical_skill_id`, `score` or null). Self-ratings are shown as such and never change a model score or the evaluation inputs. Refused while an evaluation is running. |
| Skills Profile | `POST /skills/reevaluate` (`name`, optional `canonical_skill_id`) re-judges one skill after the person added evidence for it, sending only that skill's evidence, the goal's requirements and CV experience summaries to the model, and replaces only that skill in the saved evaluation. Needs a finished evaluation and no other changed input apart from the as-of date (`409 full_evaluation_required` otherwise); one refresh runs at a time (`409 skill_refresh_pending`). `POST /skills/reevaluate-group` (`name` of the goal skill, `sub_skills` of 1 to 12 `{name, canonical_skill_id?}`) re-judges all those sub-skills in one model call under the same rules, then returns `level_before`, `level_after`, `required_score` of the goal skill and the practised `sub_skills`, and saves one level check in the goal skill's conversation. `POST /skills/chat` (`name`, optional `canonical_skill_id`, `message`) uses the saved judgement, evidence and conversation to answer questions about a skill. It confirms saved turns with `saved: true` alongside `reply` and optional `evidence`. The [safety check](SPEC.md#skills-helper-chat) returns a fixed reply with null evidence for blocked messages and saves neither turn. Chat never changes the evaluation. `GET /skills/chat?name=&canonical_skill_id=` returns that skill's saved conversation (newest 40 turns, including level checks from `/skills/reevaluate`). |
| D01–D06 / SCRUM-63–68 | `GET /dashboard-source` passively reads the saved comparison and source freshness without resuming a pending operation. |

`POST /internal/v1/assessments/roadmap` (`evaluation_id`, `evaluation_input_hash`) turns the gaps of the owner's current Evaluation (the saved comparison) into closing plans for roadmap generation: `200` with the saved assessment when its inputs are unchanged, otherwise `202` while a background operation prepares it, or `409 evaluation_changed`. `GET /internal/v1/assessments/roadmap` reports `missing`, `running`, `ready` or `failed` and resumes a pending operation. See [Roadmap assessment](SPEC.md#roadmap-assessment).

`POST /internal/v1/assessments/inputs-changed` (`source`: `career`, `cv` or `profile`) acknowledges legacy callers with the existing `202` response `{"status": "scheduled"}`. The acknowledgement schedules no work. Only internal services can reach this endpoint.

`POST /internal/v1/assessments/skill-practice` accepts the owner's full set of points from completed roadmap tasks. It compares `expected_digest` with the stored digest before replacing the set. Sending the current set again succeeds. A stale digest on a different set returns `409 practice_changed`. Only internal services can reach this endpoint.

The UI lives beside the adviser on **Roadmap**. `job_skill_gaps` and `interview_prep_gaps` contain supported/partial/uncertain outcomes as well as explicit shortfalls. Non-learning conditions and priorities remain separate. This is not a readiness guarantee.

See [SPEC.md](SPEC.md), [contract](../../contracts/api/assessment.yaml) and [service setup](../../docs/setup.md#assessment-and-roadmap-adviser). All tests use synthetic data/provider outputs; live semantic accuracy remains to be evaluated.

Model calls use the shared OpenAI Python SDK transport with OpenRouter as the cloud
default. No provider-specific SDK is required. SDK retries are disabled; existing response
limits, provider quota handling and schema repair attempts remain enforced.

Each service has its own `*_LLM_BASE_URL`, `*_LLM_MODEL` and `*_LLM_API_KEY`;
`*_LLM_ALLOW_HTTP` permits plain HTTP only for synthetic fixture providers in
development. JSON/domain validation stays mandatory. See [model setup](../../docs/setup.md#career-model-and-search-configuration).

Standalone comparison is available before a roadmap exists. Without a selected CV, saved Profile declarations can supply the evidence. Selected incomplete CVs still block comparison. Each completed comparison also includes `skill_profile`. A goal skill that Career split into sub-skills is compared against them: matched Skills Profile skills rate each sub-skill, and rated sub-skills roll up into the skill's level and target by importance ([rules](SPEC.md#sub-skills)); closing plans work from the sub-skill gaps. Context/current/dashboard reads expose evaluation freshness, processing state, completeness, evaluation time and change reasons. Assessment can raise or lower a reviewed CV level when the person adds a declaration explaining the skill. The comparison shows decimal levels, points from completed roadmap tasks, and what reaching the next whole level requires. Current and dashboard reads apply the points to the saved grades. History keeps the original grades. See [SPEC](SPEC.md#per-skill-profile-evaluation).

## Account deletion

Private `DELETE /internal/v1/assessments/account` (called by Profile) erases the owner's Evaluations, roadmap Assessments, practice points and skill chats.

## Private admin reports

`POST /internal/v1/assessments/admin/records` returns evaluation summaries and skill names for one account to Profile. It requires a separate records token and has no public gateway route.
