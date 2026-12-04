# Shared comparison (Evaluation)

The **Evaluation** is the comparison of CV and profile evidence with the career goal. It is
served by the assessment service's public `/api/v1/assessments/*` routes and typed as
`Evaluation` in the frontend. Roadmap's own **Assessment** step (closing plans per gap) is a
different thing and appears only on the Roadmap page; see the [roadmap README](../roadmap/README.md).

`useComparison` reads the current owner-scoped Evaluation and its admissible source
context. Reads never start a comparison. Home, Career Goal and Skills Profile reuse
this result.

`AutoEvaluation` (workspace layout) keeps the evaluation in step with the active CV and career
goal and renders nothing. On Career Goal and Skills Profile it submits the evaluation command on
its own when no evaluation exists or its inputs changed, once the skills are rated (the CV review
is finished) and goal research is done; each input hash is attempted once per page load, so a
failure is not retried in a loop. Other pages never start one. Roadmap shows its own outdated-plan
banner and explicit evaluation commands. Selecting a CV, a new goal revision, finishing a CV
review, starting an evaluation and route changes fire `elo:comparison-refresh`, so every
comparison re-reads.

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

Skills Profile shows skill levels only when the active CV's evaluation is current. While `processing` is `evaluating`, or while an evaluation is due and can start, it shows a Pip loading page instead (see [cv-ingestion](../cv-ingestion/README.md)).
