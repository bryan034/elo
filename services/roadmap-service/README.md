# Roadmap service

Prepares a personal study roadmap towards the user's career goal. A fixed planner form collects the schedule, with an optional chat helper to guide the user through it. The service calculates the runway, the LLM writes the plan, and the service validates it before the user reviews it. Owns settings, plan revisions, session progress and adviser chat in a separate MongoDB database.

Free accounts can generate one high-level roadmap outline for the full duration. Elo plans the first week's task details right after the outline. After accepting the first week, a Free account can request the second week. Starting the next Singapore calendar month, it can generate one additional week per month. Discarding a generated preview leaves that month's allowance used. Later objectives and manual task editing remain available. Generating a replacement outline requires Premium.

## API by capability

| Stories | Available endpoints under `/api/v1/roadmaps` |
|---|---|
| R01 / SCRUM-185–187 | `GET /workspace` restores chat, settings, runway, previews, the active roadmap and change signals. `GET /progress` polls compact operation state. `POST /messages` saves a chat helper message with the planner fields the form shows empty; it updates settings, asks about the next empty field, or prepares a preview. |
| D01–D06 / SCRUM-63–68 | `GET /dashboard-source` passively returns the owner’s active roadmap, milestone review, task readiness and workspace version without resuming pending adviser work. The active plan points to its most recently accepted immutable pace baseline, when known. |
| R05–R09 | `POST /planner/runway` calculates runway without a model call. `POST /planner/config` saves settings, including recurring blackout rules. `GET /history/{id}` reads an owner-scoped immutable plan, including earlier untimed plans. |
| R01 / SCRUM-185–187 | `POST /planner/outlines/generate` asks Assessment for closing plans and writes the outline with one brief per week. A first roadmap is activated by the operation; a regenerated one is a preview. `PATCH /planner/outlines/{id}` edits an outline; `POST /planner/outlines/{id}/accept` publishes it; `/discard` discards it. Activation queues the first open week (`planner.first_week`), which the week agent plans and publishes on the next `GET /progress` or `GET /workspace`. `POST /planner/weeks/generate` prepares a later week or a revision; `POST /planner/weeks/{id}/carryover` reviews unfinished-work choices; `/accept` publishes the reviewed week and `/discard` removes its preview. Generation uses the operation poll. Legacy and month generation routes are retired; existing accepted work remains readable. |
| Goal refinements | `POST /planner/sessions/refresh-goal-skills` updates eligible sessions after Assessment compares the changed requirements. |
| No Jira story yet | `GET /learning` lists each skill the active roadmap works on, most important first, with sessions done, missed and remaining and its next session, plus `week_allowance` (a Free account's one extra planned week this Singapore month, with `starter_month` while only the starter weeks are open; null for Premium or before a weekly outline). It reads saved data only and makes no model call. |
| E01–E07 / SCRUM-50–56 | `GET /planner/tasks` reads active tasks, optional date range, readiness and scheduling warnings. `POST /planner/tasks/add`, `/edit` and `/remove` change tasks; `/reconcile` resolves possible repeated work in a revision preview. |
| Task notes | `POST /planner/tasks/notes` saves a task's notes document: paragraphs, headings, lists, checkboxes and single-choice questions with bold, italic and underline, validated as data (never HTML) and capped at 300 blocks and 20,000 characters. Notes never change status, evidence or the schedule; a task with notes is protected when the plan is regenerated. Each projected session carries `task_id`. File attachments are not implemented. |
| T01–T06 / SCRUM-57–62 | `POST /planner/tasks/status` starts, completes or reopens a task. `POST /planner/assignments/status` remains available for compatible single-session tasks; `POST /planner/milestones/outcome` records a self-reported outcome. `GET /workspace` restores the active roadmap. Completing a study task adds skill points in Assessment. Reopening it removes those points. |
| Session planning | `POST /planner/sessions/free-times` and `/backlog-plan` calculate available times and proposed backlog moves without saving. `/move` applies reviewed moves atomically; `/save` edits a session’s name, completion criterion, skills, schedule, notes and self-ratings; `/add` creates a timed or anytime task; `/skip` removes a missed task. Writes use workspace version checks and mutation receipts. |
| Checkpoints | `POST /planner/milestones/checkpoint` records or clears a self-reported checkpoint. Generated milestones include dated checkpoints and sessions include short task names and skill links. |
| Evidence suggestions | `GET /planner/evidence-proposals` lists completed-session notes that could become Skills Profile evidence. `POST /planner/evidence-proposals/{proposal_id}/confirm` writes one to Profile only after explicit confirmation. |

New and edited task titles accept 1–19 whitespace-separated words and at most 160 characters. Existing titles remain readable; scripts without word-separating spaces are limited by characters.

[Specification](SPEC.md) · [API contract](../../contracts/api/roadmap.yaml) · [Setup](../../docs/setup.md#assessment-and-roadmap-adviser). Removed settings are cleaned from saved records at service start. The roadmap UI provides Today, Week, Month, Milestones and Progress views, an editable task panel, backlog proposals and automatic activation after creation. Legacy preview APIs remain available; partial outlines saved earlier stay readable. External calendars and automatic revision are not implemented. Live-model plan quality has not been evaluated.

Model calls use the shared OpenAI Python SDK transport with OpenRouter as the cloud
default. No provider-specific SDK is required. SDK retries are disabled; existing response
limits, provider quota handling and schema repair attempts remain enforced.

Each service has its own `*_LLM_BASE_URL`, `*_LLM_MODEL` and `*_LLM_API_KEY`;
`*_LLM_ALLOW_HTTP` permits plain HTTP only for synthetic fixture providers in
development. JSON/domain validation stays mandatory. See [model setup](../../docs/setup.md#career-model-and-search-configuration).

Roadmap reuses the saved current Evaluation (`/api/v1/assessments/current`). A missing or outdated Evaluation stops generation at once with `assessment_required`; a running one with `evaluation_running`. Generation then asks Assessment for its closing plans (`/internal/v1/assessments/roadmap`), waiting while they are written. Freshness is rechecked before publication and preview acceptance, and an evaluation without an explicit `current` status is treated as outdated. `allow_partial_assessment` is deprecated and ignored.

Generated tasks have actionable titles under 12 words and a `description` containing numbered steps and practical completion guidance. Descriptions are saved and returned with task and session views; older tasks may have a null description. Existing task edits accept descriptions and enforce the title limit for new or changed titles. Generated study tasks include up to four planned skill gains. Tasks without planned gains use their duration to calculate points for each linked or chosen skill. Each session shows the points for completing its whole task.

The workspace returns a generation checklist in `tasks`. It covers checking the Evaluation, preparing closing plans, generating the outline and publishing the first week. A failed first week gets one automatic retry before the workspace offers a retry using the saved outline. `auto_accept: true` also activates a regenerated outline without review. Experience confirmations are retired; saved answers stay readable.

Static analysis: `python -m ruff check app` (unused arguments, nested imports, swallowed exceptions) and `python -m vulture` (unused code) run in CI with `.[lint]` installed. `tests/test_code_rules.py` adds checks they do not cover.
