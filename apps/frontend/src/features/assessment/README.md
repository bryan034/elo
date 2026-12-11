# Shared comparison (Evaluation)

The **Evaluation** is the comparison of CV and profile evidence with the career goal. It is
served by the assessment service's public `/api/v1/assessments/*` routes and typed as
`Evaluation` in the frontend. Roadmap's own **Assessment** step (closing plans per gap) is a
different thing and appears only on the Roadmap page; see the [roadmap README](../roadmap/README.md).

`useComparison` reads the current owner-scoped Evaluation and its admissible source
context and reports a `phase`: `loading` while the account or input revision is being read,
`current` when the saved result's `input_hash` matches the context's `input_hash` or
`legacy_input_hash` and the server does not mark it stale, `updating` while the user's
request is being submitted or an accepted evaluation is pending or running, `ready` when
the inputs need a new run and the user can start it, `blocked` when a setup step (unfinished CV
review, missing model) or a failed run prevents one, `empty` when no evaluation exists and
the inputs are not ready, and `error`. Only a `current` result, its matches, outcomes and
skill levels are exposed; `saved` keeps the last saved result and levels during an update.
The comparison re-reads `/current` every 2 seconds while an accepted run is processing and
every 10 seconds while goal research is pending. After the selected CV review and Career Goal
research are ready, Career Goal and Skills Profile show an **Evaluate skills** banner in the
Roadmap banner slot. Clicking it submits the Evaluation and opens the processing view.
The **Generate roadmap** banner takes that slot once the Evaluation is current and the roadmap
is ready to generate. Both banners stay visible until their workflow advances.

Home, Career Goal and Skills Profile reuse the saved result. When a run began elsewhere,
Career Goal shows the Pip processing card for a first evaluation or a goal or research change.
Skills Profile shows it for a first evaluation or a CV or evidence change. Neither applies while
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
Retrying a failed task submits the saved Evaluation command to the existing endpoint.
