# Roadmap

Provider configuration: the service now reads its own `*_LLM_BASE_URL`,
`*_LLM_MODEL`, `*_LLM_API_KEY` and `*_LLM_ALLOW_HTTP`. HTTPS is required outside
explicit development HTTP mode for synthetic fixture providers. Providers receive
JSON Output plus the schema in the prompt; all responses still undergo the existing
Pydantic and domain checks. Model calls have no read timeout (15-second connect timeout) and operations
have no time budget; while one runs, its 120-second lease is renewed every 30 seconds and at each
checkpoint, so a stopped process's operation is taken over once the lease lapses. Every model call makes
at most two attempts; if both time out while connecting it fails with `model_timeout`.


## Product direction — 4 November 2026

The timed roadmap supersedes the 30 October chat-first direction and its "no exact time slots" limit. `/roadmap` is now Configure → Create roadmap → Tasks. Configure is a fixed planner form. A button opens an optional chat helper, which guides the user through the required details and fills in the form; after a plan exists, the same helper requests edits. A Career goal and admissible Assessment evidence are required, and a saved current Assessment is reused for planning. Missing or outdated evaluations require an explicit evaluation command before generation. Evidence may be a selected extracted CV plus saved Profile declarations, or saved Profile declarations alone when no CV is selected.

Jira references: G01/SCRUM-34, R01/SCRUM-41, R02–R09/SCRUM-42–49, E01–E07/SCRUM-50–56 and T01–T06/SCRUM-57–62. Retain existing identifiers/hierarchy/statuses. These stories were not re-read for this slice because Jira was not accessible; check them for conflicts.

## Configure and create

The fixed planner and optional settings chat collect the confirmed schedule. Chat
validates patches before saving them. Named rest days and rest hours are saved as
blackouts. A number of rest days a week with no day named sets `rest_days_per_week`.
An ongoing whole-day weekly blackout that covers every upcoming occurrence of a
weekday also removes that weekday’s recurring study blocks. Temporary and timed
blackouts apply only to affected dates and times.

Each chat message runs a LangGraph turn (`app/planning/chat.py`). The model reads
the saved settings as JSON, answers the message and proposes a patch. The graph
applies the patch and picks the next question from the resulting settings in form
order (`app/planning/planner_questions.py`). After the finish date, Pip asks for
the interview date or whether it is unconfirmed, then offers the interview prep
window, including the seven-day default and the option to turn it off. It then
collects daily study time, study blocks and learning focus, and offers blackouts.
Pip offers each optional setting once and will ask again when the interview date
or prep window is invalid. It asks no setup questions while editing a plan.
With a roadmap active, a message asking to add, remove, move, finish or skip specific tasks or
sessions (for example "add a task today to revise ML" or "move my Thursday tasks, I'm busy") sets
`task_actions` (at most 10) in the model output, with no week agent run. The model is sent
`sessions`: at most 60 rows from the next 14 days, then the most recently missed. `app/planning/chat_tasks.py`
treats the actions as untrusted and applies them in order with the same rules as the roadmap page's
task routes: add takes 45 minutes unless a length is given, drops skill names the plan and Skills
Profile do not know, and takes the first free start on its date, else becomes an anytime task; move
takes the first free start and fails without one; remove deletes the task with all its sessions;
complete finishes only the named session of a multi-session task; skip applies only to a missed
session. Every action but add must name a listed session. A failed action changes nothing and
does not stop the others, and the reply ends with a fixed sentence for each outcome. A turn with
task actions replans no week and revises no outline; without a roadmap it changes no task and says
one is needed.

Pip checks the latest adviser message and Ask Pip question, direct task curation requests and
submitted quiz answers for explicit content and requests for legal advice. A block or a
Decisions refusal stops generation. The adviser saves the message and fixed reply for display
and excludes both from future model context. Settings, tasks and weeks stay unchanged.
Ask Pip returns the fixed reply without saving it. Direct task curation and quiz grading
return `422 content_blocked`. Questions about legal careers remain in scope.

In the same safety request, Pip asks OpenAI Decisions whether the latest adviser message requests a whole
new next week. At confidence 0.9 or higher, the operation saves a fixed assistant reply directing
the user to **Plan next week** on the Roadmap page. It leaves settings and the plan unchanged.
Questions about navigation, existing weeks, single tasks and individual days remain available in chat.
When the chat model resolves a week request to the unplanned next window, the service gives the
same redirect. Adviser replies never open the preference check-in or spend a token.

On Free, another question in the same request checks task curation against inclusive ranges
of visible dates from today in the planner time zone. The input includes the latest message
and the previous Roadmap assistant reply to interpret short answers. An outside-access answer
at confidence 0.6 or higher prevents task design. The adviser asks for the title, steps and date,
then uses a manual add with the user's own details. For an outside-access verdict, the title,
steps and any completion criterion must come from user messages in the adviser's 12-message
context. The service also checks the resolved dates
before design and again before saving. `POST /planner/tasks/curate` combines the curation
and safety questions on Free and returns `402 premium_required` with accessible dates and the same request
for details when access is missing. Past dates return `422 past_date`. Premium skips the access
question. For allowed work, the model uses weekly briefs, nearby tasks, recent visible completed
work and the backlog to choose a specific next exercise without repeating earlier work.

`ROADMAP_DECISIONS_MODEL` defaults to `gpt-6-luna`, `ROADMAP_DECISIONS_BASE_URL` to
`https://api.openai.com/v1` and `ROADMAP_DECISIONS_TIMEOUT_SECONDS` to 5 (1–15 seconds).
The endpoint requires HTTPS without credentials, query or fragment. A blank
`ROADMAP_DECISIONS_API_KEY` reuses `ROADMAP_LLM_API_KEY` only when both base URLs are OpenAI v1.
Missing credentials, provider failures and unusable safety answers trigger the shared local safety
checks. For each routing answer, the lower of confidence and the selected
choice's probability applies when both are present.

A message asking to replan a whole week (for example "replan my week 1" or
"make this week lighter") sets `week_replan` in the model output: the `week_start` of
the outline week it means (numbered from 1, or "this week", "next week" or a named date, resolved
from today in the user's time zone), any dates named and a short instruction; a day the user
cannot study is also saved as a once blackout. `app/planning/chat_weeks.py` treats it as
untrusted: it resolves the planning window, and the account may replan an accepted week the
week rules let it revise, or plan an open current week. A Free account also needs its week
allowance, as on `POST /planner/weeks/generate`; chat never spends a week token, so a window that
needs one is left to the roadmap page, where the user confirms the spend. Inside access, the week agent revises (or plans)
that week with the instruction and publishes it straight away, like the roadmap page does.
Outside access, or with a named date outside the window, nothing changes, settings included, and
the reply is a fixed message naming the days and dates the account can replan, such as "On the
Free plan you can replan Wed 9 Jan to Tue 15 Jan (week 1). Upgrade to Premium to replan other
weeks." A failed week agent leaves everything unchanged and the reply says so.
The learning focus (chosen goal skills, learning styles and the user's own notes) is appended
to the outline and week agent system prompts (`app/planning/preferences.py`); it never overrides
their rules.
Initial
roadmap creation generates the weekly outline and activates it; the week agent then plans and
publishes its first week. The UI displays scheduled tasks without the projected objective timeline. The old plan/month generation and roll-forward
routes are retired. Existing accepted plans and month blocks remain readable.

## Weekly planning

The Generate endpoint requires a current Evaluation before it queues work. It returns HTTP
409 with `assessment_required` if the Evaluation is missing or outdated, or
`evaluation_running` while an Evaluation runs, including a refresh of a current result.
Unresolved goal changes require a new Evaluation. The worker checks the Evaluation before
using it and verifies that the same Evaluation is still current before publishing.
The worker posts the Evaluation's ID and input hash to Assessment's
`/internal/v1/assessments/roadmap` and polls every two seconds until it finishes.
If Assessment fails, generation returns its error code. The outline model receives the
closing plans. When validation rejects a draft, the model gets one repair attempt with the
errors and its previous output, and each rejection is logged with its error codes and the
deliverables of the brief items they name. If the repair also fails, the service repairs the
draft with fewer errors itself (`app/planning/outline_repair.py`) instead of failing: it drops
weeks, brief items, routines and exclusions whose references do not resolve, moves a week whose
milestone already gave way to another into the milestone before it, leaves out milestones with no
week of work and no completed work, adds each item's gap to its week and milestone, and saves the outline with a `partial_review` listing the
omissions, the requirements left uncovered and the checks still failing (`unresolved`). A repair
call whose model request still fails after its automatic retry is treated the same way. When the
model output itself still fails schema validation on its last round, `OutlineDraft.salvage_json`
keeps the valid milestones, weeks, routines, beyond-deadline items and exclusions, and the dropped
ones are listed in `partial_review.omitted_items`. Generation fails only when no usable draft was
written. The workspace response derives `uncovered_requirement_names` from the saved outline gaps. The service
waives the unresolved checks when the outline is accepted or edited.

The service derives the outline's gaps from the closing plans, one per plan (`app/planning/briefs.py`):
the id is a slug of the plan ref, the status is `unknown` with a diagnostic when the plan has no
baseline level and `confirmed_gap` otherwise. The model writes milestones, the deadline outcome,
beyond-deadline work, requested routines and one brief per capacity week: an objective, expected
outcome, an optional short `topic` (a syllabus label of at most 32 characters), up to three short `focus` points, milestone, gaps, `planner_notes` and `items`, each part of one closing-plan step with its
task ids, minutes, done-when check and a `deliverable`: a short imperative naming a concrete,
countable result tied to the goal (for example "Solve 12 LeetCode easy array problems"), with
an optional `quantity`. A quantity the deliverable text does not state in digits is cleared
rather than rejected, and items saved with the retired `unit` drop it on read. Deliverables are sized to the week's
usable hours. Outlines saved before deliverables carry none and read as the item title.
Validation adds to the milestone and week checks: each item has a non-vague deliverable (checked
when the outline is written), items total at most each week's usable minutes and at least 90% of
them (checked when the outline is written), every
reference resolves, every plan task is in an item or the plan's gap is beyond the deadline or
excluded, each plan starts its steps in order, and each item's gap is in its week's and
milestone's gaps. Outlines saved before closing plans keep their own gaps and are checked
without briefs. Earlier `partial_review` outlines stay readable.

Closing-plan steps can name a `sub_skill`. The outline receives open sub-skills in descending
`gap_priority`, the weight times the missing levels computed by Assessment. It uses that order
to prioritise brief items around prerequisites, diagnostics, and the interview date. The parent
gap ID still links milestones and weeks.

Closing plans and gaps reach the outline and week planners in planning order, each with
`planning_rank`, `selected` and `importance`: skills the user selected in `learning_topics`
(matched by trimmed, case-insensitive name or canonical skill ID) first, then the rest; within
each, essential, important, then supporting skills (Evaluation importance points 3, 2, 1), then
plans without an importance such as interview preparation; Assessment priority and name break
ties. Selected skills are planned to reach their target level before lower-ranked work gets time,
and the lowest-ranked work goes beyond the deadline first. Sub-skill `gap_priority` orders work
within a plan. Week placement places new tasks in the same order, so the lowest-ranked tasks are
the ones left unplaced, and the overview allots study time in that order. Interview-preparation
plans keep the interview-date and interview-focus rules whatever their rank.

Every generated outline is activated by the generation operation, a first roadmap or a
regeneration; `auto_accept` is ignored. Planner chat revisions and `PATCH /planner/outlines/{id}`
edits activate the same way. Activation records a history snapshot and pace baseline, and queues
`planner.first_week` for the first open week. When the outline replaces an active one, the first
window from today that can hold study is queued even when it is an accepted week: the week agent
then revises it against the new outline, keeping finished and touched work as any revision does,
and, like every revision, this one is exempt from the Free week token requirement. It writes to an in-memory working copy, so checkpoints
never save an unactivated outline and a failure leaves the active roadmap unchanged. The
`/accept` and `/discard` routes remain only to resolve an outline preview saved before automatic
activation; a stored preview never decides `planner.outdated`.

The week agent (`app/planning/week_agent.py`) plans every week: the queued first week, the next
week and revisions. Its handoff holds the week's brief, the next two briefs, only the closing-plan
steps the brief names, the week's capacity, the user's daily limit, each date's free minutes and
study slots, session length, last week's results,
skill levels, the goal and learning notes. Brief items arrive with their deliverables, which the
tasks cover between them. Each task returns the `brief_item_id` it carries out;
the service copies the item's plan ref and step and the derived gap onto the saved task. Every
brief item needs a task unless its work is carried over or moved to a later brief in
`objective_changes`, and an item's tasks come within 25% of its share of the time left for new
work. New tasks may total up to 15 minutes more than the time left for them; placement keeps
each day and week within the user's hours when it can and goes up to 15 minutes past them only
for work that does not otherwise fit. A revised brief's `estimated_minutes` is the total of its
items' minutes, whatever the model wrote (a week of an outline without closing plans keeps its
saved minutes), and weekly briefs are not checked against milestone estimates. Two model attempts
are made. When the second passes the draft checks but cannot be scheduled, one more attempt is
made, told which tasks were left out and whether each had no free slot or waited on an unplaced
prerequisite; if that attempt fails the checks, the second draft is used. When no attempt
succeeds, the service keeps the usable part of the draft it ended on (dropping tasks that redo saved work,
duplicate a key or title, lose a prerequisite or do not fit, and its later-week changes), places
it, adds a `partial_plan` reason to the preview's `target`, and lists the titles of drafted tasks it
left out in the saved week's `left_out`. A correction call whose model request still fails after its
automatic retry is treated the same way, and `WeekDraft.salvage_json` keeps the valid tasks of output
that still fails schema validation. The week fails only when nothing
can be placed.

The week agent sees each referenced step's sub-skill and its evaluated baseline and target.
Study tasks for that step must include the sub-skill in `skill_gains`. The saved gain carries
the sub-skill's name and canonical ID with the parent gap ID. Completing that task syncs points
for the sub-skill to Assessment. A completed session's note uses the sub-skill name in the
evidence proposal that the user can confirm in Profile. Older plans without sub-skill fields
continue to use whole-skill planning.

On `GET /progress` or `GET /workspace` with no operation running, a `queued` first week starts
as a `week_generate` operation and is published without a separate review if already covered.
If the first window with study time requires a token, `first_week.status` becomes
`awaiting_confirmation`. Reads never confirm a spend. The outline stays active and
`week_planning` and `week_allowance` identify that window for explicit confirmation
through `POST /planner/weeks/generate` with its week key, the current workspace version,
`confirm_token: true` and the displayed `start_date` as `confirmed_start_date`.
Roadmap verifies the date at submission, at worker startup and immediately before spending.
For a Premium account, the same reads on or after the current
window's reset day start the next window as a `week_generate` operation, recorded in
`planner.next_window` so it runs at most once per window and outline; the workspace version
check lets only one concurrent read start it. Its week is published like any later
week. A window the user already planned, or whose own planning failed, is not started again. An attempt that ends without publishing returns it to `queued`; after
two attempts it is `failed` with the last error. Send
`retry_first_week: true` to `POST /planner/weeks/generate` to publish a failed first week
against the saved outline. Planning that week by hand publishes it and also marks it `planned`.

`POST /planner/weeks/generate` takes `week_start`, optional `feedback`, `revision` for an
already accepted week, and `confirm_token` (default false). A Free window that needs a week
token is refused with `409 week_token_confirmation_required` before any model call or spend
unless `confirm_token` is true; the worker checks consent again before spending. Revisions of an
accepted week and windows already inside `premium_acc_access` never need a token. Feedback holds `workload`, `difficulty`, `note`, `confidence`,
`time_available`, `adjust_days` and `skip_task_ids`, and is saved only with that week, never in
settings. `too_much` workload accepts 70% of the new-task time. `busier` plans 75% of it and halves
the daily hours on the `adjust_days` weekdays. `freer` plans up to 125% of it, raises the weekly
hours by a quarter, and allows 1.5 times the daily hours on those weekdays, or 1.25 times on every
day when none is listed; blocked-out time and reduced periods still apply. With any feedback,
unfinished tasks are carried or split into the week and only those in `skip_task_ids` are deferred,
whatever the model or `unfinished_default` says. `week_planning` lists the `unfinished` tasks and
the window's outline objective as `focus`. `week_start` names a
planning window (`app/planning/weeks.py`, `windows`). Free windows are seven days from their
first day. Premium windows run through the first reset day (`plan_day`, defaulting to the last
day of the week) at least seven days out, between 7 and 13 days. Each window starts where the
previous one ended; after a missed window the next one starts today. Outline briefs stay keyed
by calendar week: a window plans the briefs whose middle date falls inside it, merged into one
brief with item minutes scaled to the time left for new work, and is named by the first of
them. The next window can be planned on any day, whatever the weekday or how much of the current
window is done; planning early never moves the current window's dates or its saved work.
`week_planning.plan_day` is the reset day (Premium) or the window's last day (Free), and
`reason` is `early` before it, `plan_day` from it, or `week_done` once every task is complete;
`waiting` is no longer returned. Free accounts ignore `plan_day`. No-progress windows can still
be planned and reviewed. Accepted weeks keep their exact dates.

The week agent reads progress as it stands on the planning day. `progress.upcoming` lists
unfinished tasks whose remaining sessions all fall between now and the window's first date, with
`minutes_left` and `next_date`; they are treated as projected to be done, never as missed work,
carry-over or repeats. `progress.unfinished` is the backlog (passed or deferred and not done).
`last_week` adds `tasks_upcoming` and `minutes_upcoming`. `milestone_progress` gives each outline
milestone's `estimated_minutes` against `completed_minutes`, `projected_minutes`,
`backlog_minutes` and its checkpoints `reached`. Feedback is read as: `difficulty` for how hard
recent work felt, `time_available` for the requested workload (`busier` less, `same` the usual
hours, `freer` more) and `note` for the user's focus, shaped within the brief (prompt
`roadmap-week-v13`). `previous_window` reviews the last accepted window before this one: its
dates, the briefs' objectives and expected outcomes, task counts (completed, backlog, upcoming,
rescheduled out), up to ten titles rated too hard, rated with confidence 4 or less or flagged for
review, and its checkpoints as `reached`, `unconfirmed` (date passed) or `upcoming`. The goal is
sent as role facts only, and milestones as key, gaps, prerequisites and outcome.

Week planning has two model stages. The week agent (`WeekDraft`) returns task briefs only: key,
title, label, category, one or two sentences of `instructions`, duration, kind, prerequisites,
skill gains and links (milestone, brief item, checkpoint, repeat). Closing-plan task `detail`
text is left out of its request. The service validates and schedules the briefs, then the task
planner (`app/planning/task_agent.py`, `TaskDesignBatch`) designs each placed task in batches of
eight, reading only the objective, the brief items it carries out with their closing-plan task
detail as `guidance`, its checkpoints, the matching skill levels, feedback, the interview focus
and the outcomes of its prerequisites. It returns `description`, `outcome`, `steps`,
`check_questions`, `materials` and `completion_outcome`; dates, durations, prerequisites and
skill links stay as scheduled. Keys missing, duplicated, with step minutes that do not add up or
unnumbered LeetCode practice get one repair round for those keys only; when that fails the week
fails with `model_output` and saved work is unchanged. The operation stage is `designing` while
it runs. Both stages use the generation reasoning effort.

The week agent writes actionable titles under 12 whitespace-separated words (at most 11, up to 160 characters) and brief instructions; the task planner writes a required `description` with ordered steps and practical completion guidance, observable criteria and effort. The task planner writes each step for a reader with no prior understanding of the task, whatever its difficulty, using as many steps as the task needs, up to 20. Description is stored on canonical editable tasks and returned in week previews, task reads and session views. New or edited task titles use the same word limit; historical titles remain readable. Older tasks without descriptions return null; no model-generated guidance is retroactively invented. Descriptions may be edited through the existing task edit API and retained in its change history.

Each generated task also has a required `label` naming what it is for (a project, problem set, course or topic; every step of one project shares the label) and up to eight `materials`: named resources such as LeetCode problems by number and title, book chapters or documentation sections, never URLs. A project named in the learning notes, topics, goal or objective is broken into ordered step tasks. Week validation rejects a task that mentions LeetCode without a problem number. Label and materials are stored on editable tasks and returned in previews, task reads and session views; older and user-created tasks have a null label and no materials.

Every new task is placed in a single study slot, so its `duration_minutes` is at least the shortest session and at most the longest free window of the week within the session length; the model splits larger work into tasks titled `Name (Part n of N)`, each later part listing the previous part as a prerequisite, and the same title never appears twice in a week. A task's step minutes add up to its duration, within five minutes or 10%. The placer puts prerequisites in earlier slots than the tasks that need them, even on the same day, and never outside the available study windows. A week's new tasks must come within one short session or 10% of the week's target minutes, whichever is larger, after routines and carried work, or less after `too_much` workload feedback. Milestone estimates guide the content but do not cap a week: when a milestone's estimate runs out, the model adds work that deepens the same goal instead of leaving hours unused. The outline plans every week with usable time as a full study week, with no rest or contingency weeks. The backend
places sessions only inside study blocks. The daily hours are a limit, so block time beyond them stays free, and work the blocks cannot hold is left unscheduled. Work is spread evenly over the block days, so it is not packed into the first days of the window,
respecting blackouts, timezone/DST, existing work, session limits, proportional breaks,
the daily hours, rest days, lead time and Profile reduced availability. The daily hours are
`weekly_minutes` over seven rounded up to five minutes; no date holds more unless that week's
feedback asked for more time. Saving or previewing a longer `preferred_session_minutes` is
rejected. A window's `budget_minutes` is the daily hours on each
remaining date within each week's hours; `target_minutes` is what can be placed and
`shortfall_minutes` the rest, which is never booked. Previews explain partial-window,
saved work, but not a capacity shortfall. Breaks do
not count as study. Backup blocks
are retired: enabled saved backup blocks become ordinary study blocks; disabled ones
are omitted on read.

Saved sessions, including missed unfinished sessions, count against the weekly capacity of their scheduled dates when drafting, reviewing and accepting a week. New and carried sessions share the remaining capacity. Unfinished work has explicit carry, split, defer or drop proposals. The user can review
choices at `/planner/weeks/{id}/carryover`, then `/accept` or `/discard`, only for a week preview saved before automatic publication. A generated week is published as soon as it is planned, with the model's carry, split, defer and drop choices; a revision replaces the week the same way. A split keeps
the original ID for this week's portion and creates a linked deferred remainder, so
completing the first portion cannot discard the rest. Notes and edits stay on the
original task; split history links the remainder. Future objective changes are shown
with previous values and applied when the week is published, retaining outline history.

The week summary (`planner.week_summary`) describes only the latest accepted week and is recomputed on every read from saved tasks and their history; nothing is stored. A task is planned in a week when a slot of its schedule lies in it or a history event's previous schedule did. It is completed in the week when completed with its schedule there, rescheduled when planned there, not completed and moved out (carried, split, deferred or any recorded schedule change), and not done when it is still there, past and unfinished, or removed. Tasks carried or split into the week by its own acceptance are carried; the rest are new. Sub-skill gains add to their skill's gain by the sub-skill's assessed weight, as the Assessment roll-up weights levels. Weeks are seven-day buckets before `week_start`; shares are in hundredths and sum to 1.

The week agent receives the same figures for the seven days before the planned week, with the seven before those as trend, in `week_stats`: completion and reschedule rates, minutes completed, skill points per skill, tasks carried into that week, days over the daily limit, the longest session and recent weekly shares. `WEEK_INSTRUCTIONS` tells it to lower the load after a low completion or high reschedule rate, spread work after over-limit days, keep or raise difficulty after high completion and give more time to skills that gained little; the service still fixes the week's minutes. No extra model call is made.

Mutation receipts and workspace CAS protect retries and concurrent writes. A stored week
preview depends on its outline, scheduling settings, target-week tasks and unfinished
work; unrelated progress leaves it valid. Accepted future week revisions replace only
untouched future generated tasks, preserving completed, started, edited and note-bearing
work. Legacy month blocks are read for coverage; there are no month generation routes.
Old accepted plans remain readable and gain weekly objectives through outline generation.
Reads never generate tasks. Completing a study task adds its skill points to the current level.

Settings live under Settings → Roadmap; core dates, hours, blocks, breaks and planning
day remain on the roadmap form. Appearance offers light, dark and system modes, saved
per browser; system changes are followed while the app is open.

## Capacity (`app/planning/capacity.py`)

This module is the only source of runway numbers; the frontend displays its results.

- The range is start date through target date, both inclusive. The target is the last study day. It must follow the start date, within one year.
- Weeks use the configured start day (Monday by default) in the user's IANA time zone. Partial weeks use remaining schedulable time and explain any reduction from the weekly target.
- Planning uses a date's study blocks only. A user can also move a session into the 09:00–23:00 extra-time window around them. Overlaps merge per date, so they count once. Blackouts, time already passed today, local minutes skipped by daylight saving and completed sessions are removed. Repeated local hours count once.
- A week's usable time is `min(cap - completed minutes, placeable block minutes)`. `overflow_minutes` is always 0.
- `interview_date` is optional. When it is empty or `interview_date_unsure` is true, the interview is assumed to fall on the target date. A chosen date before the start date or after the target date is reported as an `interview_outside_runway` runway issue, which blocks generation. `runway.resolved.interview_date` is the date in use, and is null without a target.
- `interview_focus_days` (default 7) marks the dates from that many days before the interview date through the interview date for interview preparation; 0 turns it off. More than the roadmap's length in days (start through target) is the `interview_focus_too_long` runway issue, which blocks generation. When the window starts or ends inside a planning window, `interview_prep` and `practice` tasks are placed on its dates first, and at least half of the new-task minutes placed on those dates must be of those categories.
- A duration resolves to a target date, with months clamped to the month's end. The target is authoritative for planning; a matching duration is reported so both controls stay synchronised.

Current Profile reduced periods lower the weekly target when enabled; zero-hour periods remove their affected dates. A malformed or out-of-range period is skipped on its own; at most the 100 latest-ending periods are applied. Publication rechecks the career goal, the selected CV, readiness and current availability, even when the evidence hash has not changed. Skill ratings, added skills, declarations and Profile edits never fail an in-flight operation.

### Blackouts

`config.blackouts` holds rules, each a whole day or a time slot, tested against real local dates:

- `once` applies on `start_date`. `daily`, `weekly` and `monthly` repeat from `start_date` until the optional `end_date`, every `interval` days, weeks or months.
- `weekly` applies on `weekdays` (Monday 0), counting intervals from the Monday-to-Sunday week of `start_date`. `monthly` applies on the day of `start_date`, or the last day of a shorter month.
- `start_time` and `end_time` limit a rule to a slot on the same day; both empty means all day. `23:59` means through midnight. An overnight blackout needs two rules.
- A slot removes only its overlap from a study block. A rule that cannot apply (ends before it starts, has one time, has a slot that doesn't end after it starts, or is weekly with no weekdays) removes nothing and is reported as a `blackout_invalid` runway issue, which blocks generation. A chat patch containing one changes nothing.
- Saved `blackout_dates` are converted to `once` rules at service start (see [Persistence and recovery](#persistence-and-recovery)), and that format change is not reported as a settings change.

## Model ownership and validation

Assessment owns the gaps and their closing plans. The model owns milestone order, the weeks each milestone gets, weekly briefs, task content and the deadline outcome. The backend derives the totals and windows from the briefs before validation (`settle_outline`): a week's `estimated_minutes` is its items' total; a milestone runs from its first week with work (no earlier than the planning start) to the last day of its last such week (no later than the target date), and its `estimated_minutes` is its weeks' minutes plus its capstones' minutes, its routine occurrences still to come and its saved work. A milestone with saved work keeps its earlier saved start; one with completed work but no new weeks closes the day before the planning start. Checkpoints and routines are moved inside their milestone. The outline agent designs each milestone's checkpoints and ends a milestone on a capstone: a project the user carries out independently with every skill its milestone and earlier ones taught, with `done_when`, `gap_ids` and `estimated_minutes`. Brief validation takes a capstone's minutes out of the usable minutes of the week holding its date (`capstone_minutes`), rejects a capstone without a project, with unknown gaps or with gaps no milestone so far teaches, and the settle step adds every gap of its milestone to the last capstone. The outline prompt asks earlier weeks to prepare for the capstone; a missing capstone is not rejected, so older outlines and outlines without one still validate. The week agent receives the open capstones dated in its window as `checkpoints`, has the brief items scaled to the time left after them, and must write each as tasks with `checkpoint_key` totalling its minutes within 15, split into parts that fit `session_minutes`; the first part lists the week's preparatory tasks as prerequisites so it is scheduled after them. When an outline is edited, the effort outside the briefs is the saved outline's estimate less its briefs' minutes, so weeks already planned are not counted twice. Completed effort is subtracted once when calculating remaining scope, and the capacity check on milestone effort runs only when the outline is written. A regeneration sends the current outline as the baseline to revise; the model returns one complete replacement and reuses a milestone key only for a milestone that continues. Publishing it keeps only the new outline's milestones: a kept task whose milestone was dropped moves to the new milestone whose window holds its date, or the nearest one, and an undated task to the earliest. An accepted week that has not ended and holds work of a dropped milestone is scrapped: its untouched future work is removed, the week moves to `week_history`, and the week agent plans it again under the new outline. A regeneration therefore treats that untouched future work as free time when it sizes the weeks; a week whose milestone continues is revised instead. The active plan may grow to 3 MiB. When an accepted week's objective changes replace later briefs, each milestone's `estimated_minutes` is recomputed from its briefs plus its effort outside them. The backend owns gap derivation and session placement. The first planning week is the first configured planning week with usable capacity. Unfinished milestones, checkpoints and routines dated before the planning start are moved up to it before validation, and the moved milestone keys are saved in `generation.clamped_milestones`.

`app/planning/validator.py`, `app/planning/briefs.py` and `check_objectives` return every error, and the errors plus the rejected output go back to the model once. A failure leaves the active plan and settings unchanged. Checks:

- **Milestones:** unique keys, valid windows inside the runway, known acyclic prerequisites finishing first, and retained if they have completed sessions. Milestone windows never overlap from the planning start on. In an outline with weeks, every milestone has a week with work unless it has completed work. Generation aims for one milestone every two to four weeks, and allows at most one per two weeks of runway (a partial week counts). Windows cover at most 28 calendar days, including both dates, with an exception for milestones with completed work. When work fits, a six-week or longer runway requires at least three milestones. Shorter runways require one milestone per full two weeks, with a minimum of one. Large gaps can span multiple milestones with distinct demonstrable outcomes. For every date range, the remaining effort of milestones wholly inside it must fit usable capacity.
- **Gaps:** only derived gaps may be named, and every gap is in a milestone or `beyond_deadline`, or its requirement is excluded with an exact quote from the current user message.
- **Briefs:** see Weekly planning. The backend derives `fits_in_runway`: it is false exactly when `beyond_deadline` lists work, and any value in a draft is replaced.

## Proposals, progress and evidence

An outline pins its base active plan, settings, career goal and CV. Activation, and accepting a stored preview, is rejected if the active plan, settings, goal or CV changed, or a session has passed. Completed sessions and their evidence notes are copied unchanged into each revision and keep their time slots.

Each generated study task names the skills it builds and the points it awards for
completion. Diagnostic tasks award zero points. For linked tasks with no saved
gains, Roadmap derives points from the task length. Roadmap sends the owner's
completed-task totals to Assessment. Reopening a task removes its points.
Milestone outcomes, notes, and self-ratings stay in Roadmap. Factual corrections
belong in Skills Profile.

### Editable tasks and compatibility

The active timed roadmap owns `editable_tasks`. A task has a stable ID, instructions, completion outcome, estimated minutes, optional assessment requirement references and milestone, prerequisite task IDs, zero or more dated segments, status, history, and a removal record. A personal task needs neither a requirement nor a schedule. Requirements refer to the assessment snapshot; a link is not evidence of coverage. Task reads flag references absent from the current snapshot or carried from a different assessment ID or input hash, and report whether the source is stale or unavailable. Explicitly selecting links again records the current assessment context.

Task mutations use the existing authenticated workspace revision, payload-bound mutation receipt and immutable active-plan snapshot. An exact retry is safe; stale versions and reused keys with different content fail. Edits and removals retain history; dependent tasks and edges remain. A changed completion outcome on a completed task requires a fresh completion confirmation before it counts for readiness. Starting a blocked task and completing directly are allowed; reopening chooses `not_started` or `in_progress`. Each new completion records its definition, time and estimated minutes at that moment. Earlier completion events without an estimate remain unchanged and must not be inferred.

`GET /planner/tasks` accepts inclusive `start_date` and `end_date` for day, week or month queries; a task with unscheduled effort remains visible outside its scheduled segments. It reports readiness reasons and unscheduled minutes. Planned dates do not establish prerequisite completion. Milestone prerequisites require an explicitly recorded, current self-reported outcome as well as valid completed member tasks; first-week sessions alone cannot establish that the projected milestone is complete. A changed milestone outcome definition requires a new confirmation. Valid manual schedules are saved even if they conflict; warnings are returned on task and workspace reads. They do not silently reschedule other work.

Task reads report `freshness` as `current`, `stale`, `not_ready` or `unavailable`. A plan is current only when its inputs are ready and its planning basis, the career goal and target revision plus the selected CV, matches the live one. Rating or adding skills never makes it stale; plans saved without a recorded basis fall back to the captured planning hash. The legacy `stale` and `source_unavailable` booleans retain their earlier meanings for compatibility; clients needing to distinguish missing inputs should use `freshness`.

Adding, removing or moving milestone tasks, or accepting a revision with changed membership, marks an existing demonstrated milestone outcome for review while preserving the earlier self-report. Reconfirmation retains the previous outcome in history. A later valid self-report acknowledges earlier removals when active tasks remain; missing or ambiguous timestamps continue to require review, and removing the final task never proves completion. A `calendar_unavailable` warning means an extreme saved date could not be checked against available study windows; the date remains readable and editable.

Existing `roadmap-v2` assignments are converted in memory for reads, with no migration on read; the first substantive task mutation saves the canonical tasks. Scheduled tasks linked to milestones project to the existing assignment shape. The older assignment-status endpoint updates the corresponding canonical task for single-segment sessions; split tasks require the task-status endpoint. Earlier untimed plans remain read-only. Existing clients need the new task endpoints to display unscheduled or in-progress work.

Split-session compatibility keys are generated without colliding with primary assignment keys. Task and session IDs remain stable: a slot's ID is derived from its position until the schedule is reordered by skipping one session, when the remaining slots save their IDs; secondary assignment keys may change on projection, including for old snapshots. No stored snapshot is migrated by a read.

Revisions retain student-created, edited, started, completed and removed tasks and related dependency records. Model-generated keys do not establish semantic identity. Week validation rejects repeated saved task titles, including completed or removed work. Generated tasks and every carry/split/defer/drop choice are published without review; the user edits or revises the week afterwards. Changes to carried work or the target week invalidate a stored preview; unrelated progress does not.

### Check yourself quizzes

Free accounts can generate three quizzes per Singapore calendar month across all tasks. Each successful `POST /planner/tasks/check/questions` uses one quiz, including **Try new questions**. The response includes `allowance` with `monthly_limit`, `used`, and `resets_at` (the next Singapore month boundary as an ISO 8601 timestamp). Premium accounts can generate unlimited quizzes and receive a null allowance.

Roadmap checks the allowance before calling the model. After validating the questions, Roadmap records the Singapore month and used count in `planner.quiz_usage`. The workspace write compares versions and retries against fresh state on a conflict. If the allowance is exhausted, the request returns `429 quiz_monthly_allowance`. Grading remains available on both plans. Roadmap stores the usage count and discards quiz content after returning it.

## Generated content visibility

Premium accounts can read the full roadmap. Free accounts can read the first two outline weeks, accepted windows, and dates strictly before the account's `premium_acc_access`. Free accounts can also read briefs whose midpoint falls before that date. An accepted window covers its own brief and any brief whose midpoint falls within the window. This includes legacy month blocks and accepted windows from a previous subscription. A generated task stays visible if it belongs to an accepted window, including when the user moves it to another date. Personal tasks are visible and editable on any date.

For a non-starter window that starts before the access end, Roadmap plans through the earlier of the window end and the access end, both exclusive. Any remaining dates in a new window become available for the next plan. A window that starts on or after the access end, or has no access end, needs a week token and the request's `confirm_token`. One token covers seven days from the later of the window's first date and today's Singapore date, so a window planned early keeps its full seven days. Roadmap saves the validated plan snapshot, sends the window's first date as `starts_on` with the spend key `roadmap-week:<candidate id>`, and checks Profile's returned access date before publishing. The key is derived from the operation, so a retried operation never spends twice, and once a spend has extended access the window is covered and any later attempt for it spends nothing. If no token is available, the request returns `429 roadmap_monthly_allowance`. Profile grants eligible Free accounts one token each Singapore calendar month. Accepted-week revisions are exempt. A capped revision preserves the existing accepted window and tasks outside the revised dates.

`GET /workspace` and `GET /learning` report `week_allowance` for Free accounts with an outline. It contains the available `week_tokens`, the nullable Singapore date `premium_acc_access`, the UTC timestamp `next_token_at` for the start of the next Singapore month, and `needs_token` for the window open for planning. Premium accounts and accounts without an outline receive null.

The workspace, dashboard source, history, learning and task endpoints apply the same visibility rules. Locked weeks retain dates and stable keys in `planner.overview.weeks`. Checkpoints retain their dates and keys with empty titles on locked dates. A milestone with at least one visible day keeps its name, outcome and skills; only a milestone with no visible day is locked. Detail that combines visible and locked work, such as the generated outline summary, is omitted or returned empty. The service applies this to response copies and keeps the original saved plans and snapshots.

## Reading a legacy generated roadmap

`POST /planner/outlines/generate` and `/planner/weeks/generate` return `{version, operation}`. Poll `GET /progress`, then read `GET /workspace` for `planner.outline_active`, `planner.week_blocks` and `planner.first_week`; `planner.outline_candidate` and `planner.week_candidate` are null unless an earlier preview is stored. The workspace also returns `tasks`, a checklist covering the Evaluation check, closing plans, outline and first week. Closing-plan subtasks become visible when Assessment returns its saved plans. Assessment resumes saved batches for matching inputs. All weekly briefs are written and saved together. The API contracts publish saved roadmap shapes.

Each `assignments` item is one to-do: `date`, `start_time`, `duration_minutes`, `task`, `completion_criterion` and `status`, changed with `POST /planner/assignments/status`. `skill_gap_ids` contains a single unambiguous current skill ID or an empty list when an explicit link is absent, stale or ambiguous; older responses without this field can use an unambiguous legacy gap or milestone association. Student changes take precedence over generated source links. Only `first_planning_week` has dated sessions. Later work exists only as milestones with `projected_start` and `projected_end`, until the user plans the next week.

## Persistence and recovery

Saved settings cannot hold the removed `buffer_percent`, `checkin_day`, `checkin_time`, `blackout_dates` or `max_daily_minutes` fields. `PlannerConfig` rejects them in requests and on read, and new records are written from that model. Earlier records are cleaned once at service start by `app/planning/retired_settings.py`, across workspace settings, previews, active plans and `roadmaps` snapshots. This is the one exception to snapshots being immutable: it removes only retired settings, and leaves saved schedules, progress and workspace versions unchanged. The service does not start if this cleanup cannot reach MongoDB. Any other unexpected saved field still fails validation, so corruption is not hidden.

`workspaces` is a private operational owner document holding chat, `planner` (config, candidate, active, confirmations), receipts and one leased operation. Each accepted or progressed plan is saved as an immutable `roadmaps` snapshot before the pointer CAS. UUID mutation IDs plus expected workspace revisions protect edits, retries and lost responses. Failed operations retain their exact request for retry, without duplicating a user message.

New preview accept and discard receipts include the action in their fingerprint, so reusing a request key for the other action is rejected. Older receipts did not record which of those two identical request bodies succeeded; retries of those ambiguous receipts return `legacy_preview_retry_ambiguous` rather than claiming success. Reload the roadmap and use a new request key for any still-needed action. Other existing receipt formats keep their previous retry behavior.

`GET /dashboard-source` is an authenticated passive read of the current active plan, workspace version, milestone review and task readiness. It does not launch a pending operation, query other sources or save legacy projections. At each new acceptance, `pace_baseline_id` is set to the exact immutable snapshot ID written for that acceptance; ordinary task and status edits retain it. A later acceptance replaces it with the new accepted snapshot. Older plans with no recorded baseline report null; the service does not infer one from generation pointers or current edits. The owner-scoped history endpoint reads a known baseline. Source consumers can compare successive workspace versions and active IDs for bounded race detection, but that does not create a cross-service transaction.

Messages save before model work. Compact `/progress` polling reads only revision and operation metadata. Provider retry delays persist. Expired leases resume on authenticated reconnect, and bearer tokens never enter MongoDB. Source and session checks fence publication. If source freshness is unavailable, saved chat and plans stay readable and progress can be recorded, but new plans wait. History is bounded to 300 messages, 1,000 operation receipts and 4 MiB per workspace.

## Earlier untimed plans

Workspace `active` and `draft` remain as older untimed plans, shown read-only under "Earlier plan", and `GET /history/{id}` can still read them. No migration runs. The endpoints and code that created or edited them have been removed.

## Configuration and limits

See setup for required service-scoped credentials. All model calls go through the OpenAI Python SDK with the service's own base URL, key and model. Operations have no time budget. Closing plans are polled every two seconds until they finish. The outline model reads the closing plans without task details or input hashes; the saved plans keep them for the week planner. The provider controls output token limits. Outlines and weeks use two domain-generation attempts each. Other limits: three worker slots, one operation per owner, 64 KiB requests, 1 MiB upstream responses and 300 KB model requests; outline requests have no size cap. Overflow is explicit, not silent truncation.

## Remaining scope

Roadmap supports [optional Google and iCloud calendars](#optional-connected-calendars). Course integrations, automatic revision without a user request, scheduled reviews, actual-time recording and conversation continuation remain unimplemented. The frontend supports weekly outline and task reviews, task editing, period views, session scheduling and backlog proposals. Live-model plan quality and effort estimates have not been evaluated, and the local 16K-context model is unlikely to fit full planning.


## Saved evaluation handoff

Roadmap reads the Evaluation through Assessment's owner-scoped API. A saved result must have
explicitly current freshness, a compatible skill profile and `stale=false`. Roadmap never starts
or waits for an Evaluation: a missing or outdated one returns `assessment_required` and a running
one `evaluation_running`, both before any model call. The outline prompt receives the closing
plans Assessment writes from that Evaluation, not the raw Evaluation; the saved outline keeps the
Evaluation snapshot, the closing plans and `roadmap_assessment_id`. Publication rechecks the planning basis (career goal and selected CV), and activation requires a current evaluation and an unchanged basis.

A roadmap is outdated when a new career goal is set, a different CV is selected, or a skill was added to the Skills Profile after it was generated. The planner view reports this as `planner.outdated`: `goal`, `cv`, `skills` or null, in that precedence, and the page asks the user to regenerate. A skill counts as added when its `canonical_skill_id`, from a CV skill claim or a manual declaration, is absent from `assessment.skill_ids`, the sorted identities recorded on the saved plan at generation; removals, rating changes and edits never count, and a plan saved without `skill_ids` is never `skills`-outdated. The skill set is not part of the publication fence, so adding a skill during generation does not abort it. Week planning always reads the latest skill levels. The workspace `context.unrated_skills` counts the goal's job skills with no level; the week agent and outline prompts treat an unrated skill as level 0.

### Roadmap views and session planning

The active roadmap groups Day, Week and Month under Schedule. Backlog, Overview and Progress are adjacent tabs. Plan settings
returns to configuration, source notices and adviser chat. A generated outline is active
immediately; there is no preview step. Generation supplies short actionable task
names, explicit skill-gap links and dated milestone checkpoints. Legacy plans derive
names/skills from saved assignments and retain readable progress.

Session writes under `/planner/sessions` reuse the owner's workspace CAS and mutation
receipts: `add`, `save`, `move` and `skip`. Timed and anytime tasks are supported.
Names, done-when criteria, chosen Skills Profile/plan skills, notes and optional
confidence/difficulty self-ratings persist on editable tasks. Original generated
wording is retained for restoration. Notes and ratings never change assessed skills.
The task editor preserves long formatted text across runs of up to 2,000 characters.
Drafts beyond the document limits of 300 blocks or 20,000 characters stay in the editor
for correction. Replanning a task targets the accepted week of the selected session.
Without a session, it targets the earliest planned date.
`free-times` and `backlog-plan` calculate proposals without persisting them; only an
explicit move applies a proposal. Moves are validated together against the saved
schedule and capacity. Checkpoint reached timestamps are explicit user reports,
separate from demonstrated milestone outcomes.

A split preview calls `free-times` with `split: true`, a session ID and the duration of
the remainder. It reserves the shorter first part in a copy of the plan. Confirm with
`save` using only `changes.split` containing `minutes` to keep, `date` and `start_time`
for the remainder. The source must be a single unfinished timed session. Each part
needs at least five minutes. Fully timed steps must add up to the original duration
and the cut must fall between steps. The remainder must fit a valid session window
after the first part, before the day of any scheduled unfinished dependent task.
The second slot gets a new ID. Both slots share one task, notes and skill credit.
The service projects each slot's steps when their boundaries match, and the task
completes only after both sessions do. No new collection or stored field is needed.

### Scheduling and retry invariants

Runway calculations, routine placement, week placement, fixed-slot acceptance and
strict session moves share deterministic scheduling constraints. Explicit manual
detail edits retain the existing conflict-warning behaviour. Free-time and backlog
proposals may use the extra-time window. Batch moves validate the final schedule,
including swaps, without retaining the old slots as false conflicts.

Anytime tasks consume their day/week effort budget without occupying invented clock
times. Weekly analytics count only segments belonging to the week being summarised.
New tasks that depend on carried work wait for its last rescheduled session and break.
If the work is deferred, dropped or only partly scheduled, those tasks stay unplaced.
Split work retains notes on the original portion and records a linked remainder;
dependents require that remainder before the complete prerequisite is considered done.
Unfinished-work overflow fails explicitly rather than silently omitting tasks.

Explicit evidence confirmation uses stable proposal content as its identity. Unrelated
progress does not reoffer the same confirmed evidence. Roadmap reserves the proposal
hash and original Profile command in the owner's `evidence_confirmations` record.
The hash binds the note and skill name. A matching declaration is reused only when
there is exactly one match. Retries after a lost response replay the original command.
After Profile acknowledges the write, retries use the saved Profile version to finish
the local confirmation without sending the note again. Completing a task adds
practice points in Assessment. Submitting a suggestion to Profile requires explicit confirmation.


## Goal changes after acceptance

The active roadmap stores the goal target and requirement versions from Assessment. A new target makes the old roadmap's generated work read-only; the user can still add their own tasks. Finished work and saved revisions remain available. Configuring and accepting a replacement remains available under the existing plan allowance.

A refinement keeps the active roadmap usable. The workspace lists changed skills, and the task list flags outdated requirement links. Update the changed requirements in Assessment before refreshing sessions. Each refresh rewrites up to 12 eligible generated tasks or adds practice for newly added skills. New tasks use available study slots or appear as unscheduled tasks. It retires untouched future tasks for removed skills when no other task depends on them. Started, completed, edited and recurring tasks keep their definitions and history. The accepted outline and milestone estimates still describe their original scope. Generate a revised outline to revise longer-term objectives or routines.

## Optional connected calendars

Roadmap stores one connection per owner and provider. Google uses offline OAuth with PKCE. Only `APP_ENV=development` allows new Google connections. Other modes allow existing links to sync, change calendar selections and disconnect. iCloud reads up to ten public calendar feeds, one per share link, read only and without account credentials; recurring events are expanded locally. Ten-minute, single-use consent and selection tickets are owner-bound. Google refresh tokens and iCloud links are encrypted independently of saved plan snapshots. Roadmap never stores account passwords; Apple connections saved with a password by earlier versions are removed at service start. Calendar selection permits up to ten busy sources per provider and one writable destination among them. The saved Google consent can change the selection without a new authorisation, offering writable calendars only when edit access was granted. Removing the destination calendar stops publishing and leaves its events in place; removing a provider's last calendar disconnects it. Clients receive opaque calendar identifiers, never provider identifiers or share links. The provider permission can be broader than the access elo exercises.

A background pass runs every minute, with manual refresh available. It reads busy times through the next 367 days, excluding its own session mirrors. Failed reads retain the last good intervals and expose a retry message. Study blocks, extra time, breaks, blackouts and daily limits still apply. A changed calendar can move a future session or leave it unscheduled. Calendar shows unplaced tasks and sync retries them when space opens. A pending plan operation defers rescheduling until the next pass.

Only timed unfinished sessions are published. A session keeps its event identity through moves. Valid external start-time changes move the session, with simultaneous elo edits and scheduling constraints taking precedence. Titles and durations come from elo. Deleting an external copy stops updates to that copy without deleting the task. Disconnecting leaves published events in place. Calendar downloads claim eligible session IDs atomically per owner. The browser cannot confirm saving a file, so cancelling a download after the claim still counts.
