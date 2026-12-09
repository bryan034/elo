# ui

Reusable visual primitives. `PageFlow` links Career Goal, Skills Profile and Roadmap and marks the current page.
`Toast` (`useToast`) is the short confirmation pill used on Home. `JourneyVisual` is the illustration on the signed-out entry page. `PathMark`
is retained as an unused primitive; decorative path graphics do not appear on workspace pages.
`ProcessingCard` and `SkeletonRows` (`processing-card.tsx`, styled in `styles/processing.css`) are the shared
processing card and placeholder for long-running work (Career Goal “Skills needed”, Evaluation, Roadmap generation).
The card shows the backend's task list (`ProgressTask`: id, label, status, detail, subtasks) with `TaskChecklist`: a tick when a task is done,
a spinner while it runs (top-level spinners turn more slowly than subtask spinners), a dashed circle when pending and a cross when it failed.
An elapsed `Xm Ys` timer sits beside the title and each started top-level task; finished tasks keep their final time. Each task carries the backend's `started_at`/`finished_at`, so the times keep running while the user is on another screen or reloads;
a task without them falls back to times measured in the browser and kept in `localStorage` per card title. `estimateMinutes` adds “This may take up to N minutes to generate.” while work runs.
Tasks with subtasks show “done of total” and keep their subtasks folded until the user expands them; a section with a failed subtask opens on its own. Pip’s full-body working animation sits below the list and stops when a task has failed.
The CV preparation screens use the same mascot, and pending chat replies use Pip’s profile photo and the shared “Thinking…” label.
`PremiumDialog` (mounted once in the workspace layout) opens on the `elo:premium-required` window event that the Career, CV and Roadmap API clients dispatch for a 402 `premium_required` response or a 429 `career_monthly_allowance`, `cv_monthly_allowance` or `roadmap_monthly_allowance` response, and that local plan pre-checks dispatch without a request (Free accounts whose monthly goal or CV upload is used, CV source re-uploads, locked roadmap weeks, and outline regeneration); it compares Free with Premium, highlights the blocked feature (the `plan` feature, sent by the My profile upgrade button, shows a neutral elo Premium label and highlights nothing), and its upgrade button requests a Stripe Checkout link from Profile billing and redirects there. The same event makes `ProfileProvider` re-check the session at once, and the dialog closes itself when that re-check shows a Premium account.
