# Pip's tour

A guided walkthrough of up to seven steps. Step copy, routes, mascot poses and highlight targets are in `tour-steps.ts`; the state and navigation are in `tour-provider.tsx`; the coach card is `product-tour.tsx`, styled by `src/styles/tour.css`.

## When it starts

- **First run:** finishing onboarding stores `elo.tour` in `sessionStorage` for that account. `TourProvider`, mounted in the workspace layout, starts the tour for the matching account and clears the flag when the tour is finished or skipped. Signing in to an existing account and the onboarding preview never set it.
- **Replay:** **Give me a tour** on `/settings`.

Finishing a first-run tour opens `/career-goal`; skipping it (button or Escape) opens `/dashboard`. A tour started from Settings returns to `/settings` either way.

## Skipped steps

Steps the account has already completed are left out, and "Step N of M" counts only the steps shown. The checks are in `tour-completion.ts` and are read-only:

| Step | Left out when |
|---|---|
| Career Goal | a career goal is saved |
| Skills Profile | it lists at least one skill |
| Evaluation | a current saved Evaluation exists, or a saved one is being updated |
| Roadmap | a roadmap is active |

The introduction, Home and Pip chats steps always show. The checks run only while a tour is on its introduction; leaving it fixes the list of steps. A check that is still loading or has failed keeps its step.

## Highlights

Each step highlights the first visible element matching its selectors, usually a `data-tour` attribute on the page. Without one, for example when the page shows a different state, the card stays centred. At 820px and narrower the card is a sheet at the bottom of the screen, or at the top when the highlight is low on the page.

The values in the Skills needed and study session cards are labelled **Example** and are not the user's data.

## Not implemented

Tour completion is not saved to the account. A first-run tour that is still unfinished when the tab closes does not start again, and nothing is shared across devices.
