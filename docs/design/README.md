# Workspace UI

The November 2026 redesign follows the "elo — Redesigned Screens" design canvas. It adds a deep green (`--forest` #116149) for importance and relevance, and status colours (ready, getting there, to build, gap, partial) that differ in lightness as well as hue. Career Goal uses a dark goal header and tab pages; Skills Profile uses relevance-coloured skill chips. See the [frontend README](../../apps/frontend/README.md#redesign-alignment--10-november-2026).

## Current visual system

The October 2026 revision uses the user-supplied Elo SVG and palette, drawing its
broad hero composition, generous spacing, large left-aligned sans-serif headings
and restrained controls from the [Ebury reference](https://land-book.com/websites/94987-ebury-global-growth-unlocked).
The public entry keeps its mint-mist background with a text-led introduction.
Decorative path illustrations have been removed from account and workspace pages. Login/registration keep the same header
and typography with a dedicated form. Dashboard, navigation, onboarding, CV chat
and career briefings share the visual language without changing their APIs.

| Token | Hex | Use |
|---|---|---|
| Ink | `#111827` | Wordmark, primary text, buttons, dark panels |
| Mint | `#34D399` | Goal point, status and visual accents |
| Snow | `#F8FAFC` | Application background |
| Mint Mist | `#ECFDF5` | Hero, selected navigation and soft accents |
| Cloud | `#F1F5F9` | Neutral controls and surfaces |
| Slate | `#475569` | Secondary text |
| White | `#FFFFFF` | Logo surfaces and form panels |

Inter remains bundled locally. Display headings use regular/medium weights and
tight spacing. Dark green (`#116149`) is an accessible text companion to mint;
error and warning colours keep their semantic meaning. Desktop navigation uses a persistent left sidebar ordered by the journey
(Home, Career Goal, Skills Profile, Roadmap, then Search Jobs in development). Network, Events in development and Calendar sit below a divider. At 820px and below, phones get
a compact sticky top bar (elo mark, the page title once the page heading scrolls away, and a profile link) and a bottom tab bar of
the main sections plus More, which opens a bottom sheet with the remaining pages, Pip chats, Settings, the profile and Sign out.
Settings displays all its sections together in a two- or three-column grid. Sidebar links, Pip chats and Notifications share the same type size, spacing and keyboard focus treatment across workspace pages.
Pip docks above the tab bar. At 600px and below, dialogs and side chats become bottom sheets. Session time fields, timer buttons, session navigation and notes toolbar buttons have at least 44 × 44px touch targets at these widths.
At 600px and below, the bottom tabs float above the safe area. Home puts the next session and Pip together, followed by the remaining checklist and weekly progress. Career Goal keeps Refine goal visible and groups replacement and deletion under Manage goal. Skills Profile links the active CV to the saved CVs. Roadmap keeps Schedule, Backlog, Overview and Progress visible. Schedule switches between Day, Week and Month. Overview groups Full plan, Week overview and Milestones. Calendar’s day view includes a seven-day picker.
Phone pages use 16px gutters,
44px touch targets, 16px form inputs and sentence-case labels, and hide decorative previews. Keyboard focus and reduced-motion support are preserved.

Career Discovery and Goal conversation share the full-screen chat layout, elo avatar
and bordered assistant bubbles, mint user bubbles, and the bottom message input.
Discovery keeps its session history, conversation details and research controls in
this layout.

### Shared conventions

- **Errors:** `src/lib/errors.ts` turns failures into one actionable line. Aborted
  requests show nothing; model and validation codes (for example `assessment_output`)
  get plain wording, and the original message is logged to the console only.
- **Loading:** `Skeleton`, `CardSkeleton`, `PageSkeleton` and `ChatSkeleton` in
  `src/components/ui/workspace-ui.tsx` replace "Loading…" text with placeholders shaped
  like the final content. Counts and empty states appear only after data loads.
- **Caveats:** each page keeps its disclaimers in one `InfoTip` (the **i** beside the
  page title), not in sentences repeated across cards.
- **Dates and durations:** `src/lib/format.ts` writes "Tue, 4 May 2027" and "10 hours"
  everywhere, including ISO dates and minute counts inside chat replies.
- **Arrows:** ↗ marks only links that leave elo, such as applying on an employer's site.
- **Docked side chat:** from 1101px an open chat narrows `main`, which becomes the
  `workspace` query container. Pair a page's multi-column `@media` rule with a
  `@container workspace` rule in the same stylesheet so it also collapses beside the chat.

`apps/frontend/public/brand/elo-logo.svg` contains the supplied artwork with its
non-rendering provenance metadata removed and whitespace cropped via its viewBox.
`elo-mark.svg` reuses the supplied symbol for the favicon and chat identities.
Workspace introductions use compact headings and direct actions rather than oversized
banners. The signed-out entry page uses `JourneyVisual`.
No external fonts, images or additional dependencies are needed at runtime.
The final shared overrides live in `apps/frontend/src/styles/elo-theme.css`.

### Locked sections of Pip’s plan

[`PipPlanLock`](../../apps/frontend/src/components/ui/pip-plan-lock.tsx) supplies the
shared preview in Calendar, Roadmap and Home. The surrounding view keeps its own
dates, cards and controls. Place the preview in the space for locked plan details,
with enough room for the button text to wrap at narrow widths. Neighbouring locked
items in one section share a single preview.

- The preview is frosted glass: a translucent, blurred surface whose tint, border,
  text and placeholder shapes follow the text color of the surface behind it, so it
  suits light cards, dark theme and the dark Home hero.
- Roadmap Overview’s **Task breakdown** uses the stronger frost. Its heavier blur
  and diffuse color cover the locked columns. Skill labels stay visible at the
  left. Only open spans have bars.
- Pip stays at 48 pixels beside the transparent **View Pip’s curated plan for you**
  button. The leaf at the end of his arm is 12% larger and tilts gently toward the button while Pip
  blinks occasionally. Reduced motion uses the stationary pose. The button opens
  the existing Premium dialog and shows a visible keyboard focus ring.
- Dates, manual tasks and calendar events sit outside the frost, where their
  existing controls remain available. Placeholders use fixed, decorative shapes.

## Original reference

`elo-web-v1.html` is the user-supplied original design reference, preserved
without executing its scripts in the application. The live app uses typed React
components, Next.js page navigation and existing profile endpoints.

The original Resume & Tracker reference is historical. The live navigation now
separates Skills Profile (`/cv`) from Search Jobs (`/jobs`). The development Jobs workspace
uses Find jobs, Saved and Applications. Real listings send users to employer sites to apply.
A separate, explicitly labelled local employer accepts test applications for development checks.

The development Events workspace uses For you, Explore, Saved, Going and Hosting. External
registration links lead to the organiser. Member events show remaining seats and a separate
registration confirmation. Only confirmed attendees and organisers see private meeting links.

Events and Jobs leave space beside the content for Pip above 600px. Opening the side chat hides
the default floating launcher until the chat closes. A member’s custom position takes precedence.
On phones the launcher sits in the top bar.

The visual reference defines the sidebar, typography, colour tokens, cards, tables
and responsive layouts. Sample users and activity are not live application data:
the integrated screens use empty states until the relevant service is implemented.
Profile and planning-preference controls are connected to the Profile service;
the Roadmap screen shows their saved summary. Saved CV upload, review and clarification
are available. The [Network pilot](../../services/socials-service/SPEC.md) supports
member profiles, expert listings, connections, messages and coffee chat requests.
Only accepted chats appear on the Roadmap agenda.

See the [Profile service README](../../services/profile-service/README.md) for
available endpoints and service rules. Endpoint lists are maintained there rather
than duplicated in this design guide.

Google sign-in stays inline on the account form when enabled. Successful access
opens onboarding or the dashboard according to the saved profile. Local-test mode
continues to work without Google. Profile saves update the shared workspace state.
Home never substitutes a progress percentage for unavailable roadmap data.

## Earlier typography revision

The original condensed Barlow headings were replaced at the user's request after
checking Revolut's Singapore page. Revolut declares Aeonik Pro for headings and
Inter for body text; the font publisher also identifies Aeonik Pro in its Revolut
case study: https://cotypefoundry.com/fonts-in-use/revolut.

elo bundles Inter for both headings and body text. The earlier revision used
medium weight, normal case and tighter tracking; labels/buttons no longer use the
condensed, widely spaced uppercase style. This is a visual approximation for the
display face, not a claim to include Aeonik Pro. An exact heading match requires
licensed Aeonik Pro webfonts. Once provided, declare those with `@font-face` and
change `--font-heading` in `src/styles/globals.css` (under `apps/frontend`).

## Saved career briefing

The `/career-goal` overview follows the supplied career-briefing reference while
retaining live saved data and shared workspace navigation. See the
[data map, implemented limits and proposed database extensions](career-briefing.md).


Home, Career Goal and Skills Profile share one layout language (dark hero, rounded white cards, pill
controls) defined in `src/styles/workspace-pages.css`. Home shows the next planned session or the open set-up
step, goal match, the roadmap week and progress derived from saved data. Evaluation states distinguish loading,
missing, stale, running, partial and failed. Have / Partial / Gap / Unknown
refer to evidence; missing evidence never becomes a gap. OR alternatives retain a
separate label. Skills Profile shades evidence referenced by the current comparison;
relevance ratings and numerical scores remain unavailable pending an approved rubric.
CV confirmation expands within the transcript so it preserves the conversation area.
Roadmap shows a partial-research note and refreshes idle context without replacing drafts.
