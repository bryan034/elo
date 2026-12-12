# styles

Shared styling loads in this order: `globals.css` (layout, controls and feature
styles), `career-briefing.css` (saved-goal presentation), then `elo-theme.css`
(current brand tokens and responsive visual refinements). Update the named
palette in `elo-theme.css` when changing shared colours. Mint is an accent;
dark green provides readable text on mint-mist surfaces. Error/warning colours
remain semantic. Fonts are bundled locally under `public/fonts/`.

The light theme keeps the existing ink and mint sent-message styles. CV question
shortcuts appear in the scrollable conversation, without a separate question-review
panel above the composer.

Light is the default. Settings stores the choice in the `elo-theme` cookie.
The root layout reads it and renders the theme on the first paint. Dark overrides
live in `elo-theme.css` under `:root[data-theme="dark"]`. Sent messages use mint
with `--on-mint` text in dark mode.
