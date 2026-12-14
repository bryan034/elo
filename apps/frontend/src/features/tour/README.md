# Pip's tour

A guided walkthrough of up to seven steps. Step copy, routes, mascot poses and highlight targets are in `tour-steps.ts`; the state and navigation are in `tour-provider.tsx`; the coach card is `product-tour.tsx`, styled by `src/styles/tour.css`.

## When it starts

- **First run:** finishing onboarding stores `elo.tour` in `sessionStorage` for that account. `TourProvider`, mounted in the workspace layout, starts the tour for the matching account and clears the flag when the tour is finished or skipped. Signing in to an existing account and the onboarding preview never set it.
- **Replay:** **Give me a tour** on `/settings`.

The introduction opens Home (`/dashboard`), on a first run, a replay and **Back**.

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

## Moving between steps

Every step has its own route; Pip chats is shown on Home. The provider opens the route, and returns to it if the browser moves elsewhere during the tour. The screen stays dimmed with no card until the page is open and ready:

- the step's first selector is on screen, or a later one once nothing on the page is marked `data-tour-pending` (Home marks its progress check);
- or the page has settled without a target (`emptyWhen`: Evaluation on the Career Goal chooser);
- or 1.5 seconds have passed on the page.

## Highlights

Each step highlights the first visible element matching its selectors, usually a `data-tour` attribute on the page. A target that appears or moves later is followed. The card fades in unless reduced motion is requested. On desktop the card stays centred when there is no target. At widths up to 820px or heights up to 500px, the card becomes a scrollable sheet. It leaves room for the beginning of the highlighted section and the device's safe area. Each step starts at the top of the card.

The values in the Skills needed and study session cards are labelled **Example** and are not the user's data.

## Not implemented

Tour completion is not saved to the account. A first-run tour that is still unfinished when the tab closes does not start again, and nothing is shared across devices.
