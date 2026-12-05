# Shared comparison (Evaluation)

The **Evaluation** is the comparison of CV and profile evidence with the career goal. It is
served by the assessment service's public `/api/v1/assessments/*` routes and typed as
`Evaluation` in the frontend. Roadmap's own **Assessment** step (closing plans per gap) is a
different thing and appears only on the Roadmap page; see the [roadmap README](../roadmap/README.md).

`useComparison` reads the current owner-scoped Evaluation and its admissible source
context and reports a `phase`: `loading` until the first read for the account completes,
`current` when the saved result's `input_hash` matches the context's `input_hash` or
`legacy_input_hash` and the server does not mark it stale, `updating` while an evaluation
is pending or running (or `/current` sets `updating`) or when the result is out of date and
nothing blocks a run, `blocked` when it is out of date but a setup step (unfinished CV
review, missing model) or a failed run prevents one, `empty` when no evaluation exists and
the inputs are not ready, and `error`. Only a `current` result, its matches, outcomes and
skill levels are exposed; `saved` keeps the last saved result and levels during an update.
While `updating`, it re-reads `/current` every 2 seconds (10 while waiting for goal research).
The frontend never starts an evaluation on its own: Assessment starts one when its inputs
change. Home, Career Goal and Skills Profile reuse this result. Career Goal shows the Pip
processing card only for `goalEvaluationPending` (an update with nothing saved yet, or the update's
reasons include `goal_changed`/`research_changed`); Skills Profile only for
`skillsEvaluationPending` (`cv_changed`/`evidence_changed`). Neither applies while
`skill_refreshing` (a one-skill re-judge, shown only in the skill chat) or while the first
read after opening or refreshing the page is in flight. Otherwise the page keeps
the last saved data through `withSavedEvaluation` and updates in place when the run finishes.

On the first load for an account, `useComparison` also reads `GET /snapshot`, the Current and Context
views rebuilt from the inputs Assessment saved at the owner's last live read, without calling other
services. If it lands before `/current` and `/context`, its phase and levels are shown at once; the
full reads then replace it, and a snapshot arriving after them is ignored. Snapshot data never
schedules polling, starts an evaluation or supplies a command's version.
Selecting a CV, a new goal revision, finishing a CV review and starting an evaluation fire
`elo:comparison-refresh`, so every comparison re-reads; focus re-reads too.

Reads restore pending work without submitting a new comparison. Polling resumes
running operations; failed retries restore their command/checkpoint. Ambiguous
transport retries keep the mutation UUID. Source conflicts refresh versions;
changed-input failures start a fresh operation. Account changes abort old reads
and hide their results. Current/source hashes and page goal revisions guard stale
markings. Partial research is labelled before submission and in the saved result.

Outcome labels describe evidence, not tested mastery. Supported OR alternatives
remain distinct from personal support. Home's top gaps use confirmed-shortfall
components and the Evaluation's priority order, excluding satisfied alternatives.

See the [Assessment specification](../../../../../services/assessment-service/SPEC.md)
and [published contract](../../../../../contracts/api/assessment.yaml).

`EvaluationStatusPanel` shows server-derived freshness, processing, completeness, evaluation date and change reasons on Roadmap. Roadmap offers explicit evaluation commands; reads only restore already-pending work. A source-check failure hides current skill markings and displays Unable to verify.

Skills Profile shows skill levels only when the active CV's evaluation is current. While the comparison is `loading` or `updating`, it shows a Pip loading page instead (see [cv-ingestion](../cv-ingestion/README.md)).

The Evaluation processing card renders the task checklist from `GET /current`.
The evidence task shows when the Evaluation is waiting for Career Goal research.
Retrying a failed task submits the saved Evaluation command to the existing endpoint.
