# Pip's tour

A seven-step guided walkthrough. Step copy, routes, mascot poses and highlight targets are in `tour-steps.ts`; the state and navigation are in `tour-provider.tsx`; the coach card is `product-tour.tsx`, styled by `src/styles/tour.css`. It calls no API of its own.

## When it starts

- **First run:** finishing onboarding stores `elo.tour` in `sessionStorage` for that account. `TourProvider`, mounted in the workspace layout, starts the tour for the matching account and clears the flag when the tour is finished or skipped. Signing in to an existing account and the onboarding preview never set it.
- **Replay:** **Give me a tour** on `/settings`.

Finishing a first-run tour opens `/career-goal`; skipping it (button or Escape) opens `/dashboard`. A tour started from Settings returns to `/settings` either way.

## Highlights

Each step highlights the first visible element matching its selectors, usually a `data-tour` attribute on the page. Without one, for example when the page shows a different state, the card stays centred. At 820px and narrower the card is a sheet at the bottom of the screen, or at the top when the highlight is low on the page.

The values in the Skills needed and study session cards are labelled **Example** and are not the user's data.

## Not implemented

Tour completion is not saved to the account. A first-run tour that is still unfinished when the tab closes does not start again, and nothing is shared across devices.
