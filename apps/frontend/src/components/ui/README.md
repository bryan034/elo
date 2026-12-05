# ui

Reusable visual primitives. `PageFlow` links Career Goal, Skills Profile and Roadmap and marks the current page.
`Toast` (`useToast`) is the short confirmation pill used on Home. `JourneyVisual` is the illustration on the signed-out entry page. `PathMark`
is retained as an unused primitive; decorative path graphics do not appear on workspace pages.
`ProcessingCard` and `SkeletonRows` (`processing-card.tsx`, styled in `styles/processing.css`) are the shared
progress card and placeholder for the Career Goal “Skills needed” and Roadmap generation screens.
The card and CV preparation bars start at the percentage for the current stage.
While processing, `useCreepingPercent` adds one percentage point every 1,500 ms and stops one point below the next stage's threshold.
The progress card shows Pip’s full-body working animation below the bar. The CV preparation screens use the same mascot, and pending chat replies use Pip’s profile photo and the shared “Thinking…” label.
`PremiumDialog` (mounted once in the workspace layout) opens on the `elo:premium-required` window event that the Career, CV and Roadmap API clients dispatch for a 402 `premium_required` response or a 429 `career_monthly_allowance`, `cv_monthly_allowance` or `roadmap_monthly_allowance` response, and that local plan pre-checks dispatch without a request (Free accounts whose monthly goal or CV upload is used, CV source re-uploads, locked roadmap weeks, and outline regeneration); it compares Free with Premium, highlights the blocked feature (the `plan` feature, sent by the My profile upgrade button, shows a neutral elo Premium label and highlights nothing), and its upgrade button requests a Stripe Checkout link from Profile billing and redirects there. The same event makes `ProfileProvider` re-check the session at once, and the dialog closes itself when that re-check shows a Premium account.
