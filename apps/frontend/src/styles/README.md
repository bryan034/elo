# styles

Shared styling loads in this order: `globals.css` (layout, controls and feature
styles), `career-briefing.css` (saved-goal presentation), then `elo-theme.css`
(current brand tokens and responsive visual refinements). Update the named
palette in `elo-theme.css` when changing shared colours. Mint is an accent;
dark green provides readable text on mint-mist surfaces. Error/warning colours
remain semantic. Fonts are bundled locally under `public/fonts/`.

Sent message bubbles in CV/manual intake, Career Discovery, saved-goal chat and
Roadmap adviser use the shared mint accent (`--mint`) with ink text. CV question
shortcuts appear in the scrollable conversation, without a separate question-review
panel above the composer.

Theme: light is the default. `/settings` stores the choice in the `elo-theme`
cookie (`src/lib/theme.ts`); the root layout reads it and renders
`<html data-theme>` on the server, so the first paint is already themed. Dark
overrides live in `elo-theme.css` under `:root[data-theme="dark"]`. Mint
surfaces take `--on-mint` text in dark mode, and sent chat bubbles are mint in
dark mode in every chat.
