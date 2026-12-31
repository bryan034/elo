# Frontend

Next.js App Router, React, TypeScript, and a Node.js runtime.

The UI uses the supplied Elo logo and seven-colour palette (Ink, Mint, Snow, Mint Mist, Cloud, Slate and White, defined in `src/styles/elo-theme.css`), with tints only of those colours. Workspace pages use a persistent left sidebar and compact content introductions; phones use a compact top bar and a bottom tab bar with a More sheet. Shared navigation, forms, chat and saved-goal
briefings use the same visual system. Fonts are bundled in `public/fonts/` with
the Inter OFL licence; no runtime font request is needed. The browser tab icon uses the supplied `public/brand/elo-app-icon.svg`, referenced by the root layout metadata. See the
[design guide](../../docs/design/README.md) for tokens and asset provenance.

## Screens and data

| URL | Status |
|---|---|
| `/` | Public career planner introduction, sample skills comparison, weekly study plan, Singapore career guides, FAQ and account links. Pip’s skippable 4.1-second welcome plays on each direct signed-out visit, including reloads, and respects device and elo reduced motion settings. New visitors need no Profile API calls. Returning sessions resume onboarding or the saved start page. |
| `/careers/[slug]` | Public role guides for junior data analysts and software engineers in Singapore |
| `/guides/[slug]` | Public guides to comparing a CV with a job description, planning a first job after NS and switching careers |
| `/dashboard` | Protected **Home**: welcome hero with the roadmap timeline, today's to-do list, this week's progress and backlog, roadmap and next checkpoint, and a cited tip or practice question; see the [dashboard README](src/features/dashboard/README.md) |
| `/career-goal` | Saved career briefing with the skills the role needs by category, marked from a saved comparison when one exists, collapsible role/research context, guided refinement and CV handoff; accounts with no goal see the route chooser |
| `/career-goal?new=1` | Route chooser for replacing the goal; the previous goal stays saved until a new one replaces it |
| `/career-goal/job-description` | Job-description intake (text, URL or document); `?new=1` keeps the previous goal until extraction succeeds |
| `/career-goal/discovery` | One saved chat per account: resume card, seven-topic rail, three suggested directions, research after a direction is confirmed, and Start over |
| `/career-goal/chat` | Saved-goal Q&A or separate career exploration; `?refine=1` opens guided goal refinement |
| `/onboarding` | P13/P14 full-screen question-by-question setup, ending with Enter elo |
| `/profile` | Name and plan hero (Free: Upgrade to Premium opens the Premium dialog; Premium: Manage billing), Free monthly usage for goal, CV uploads and roadmap weeks, education and employment summary with inline Edit profile, and Plan and billing / Change password tiles |
| `/profile/buy-week` | Opens the Buy a week dialog on the profile; paid weeks go through Stripe Checkout |
| `/profile/edit` | Background/employment editing, an editable Network profile section with a Preview card popup, planning preferences, directory search and save/retry |
| `/onboarding/preview` | Development-only replay with fresh, unsaved answers |
| `/roadmap` | Planner form with an optional chat helper, repeating blackouts and runway, generated roadmap review, timed sessions and revision previews |
| `/cv` | **Skills Profile**: summary-first evidence, CV upload-to-review, guided manual intake, interpreted clarification and correction/reconciliation |
| `/jobs` | Development-only **Search Jobs** separates Find jobs, Saved and Applications. Real applications use employer sites. Test submissions go to a local receiver. See [Jobs](src/features/jobs/README.md). |
| `/chats-socials` | Network, opt-in member cards with cropped photos and editable experience from the selected CV, Pip navigation and live match suggestions, Premium directory, goal-based recommendations, search, skill and field filters, private bookmarks, connections, direct messages, coffee chats, host profile and availability controls, expert inbox and team review |
| `/chats-socials/profile` | Full-page My profile for the Network card: photo, headline, experience, Discover visibility and a Preview card popup; Back returns to Network |
| `/chats-socials/apply` | Save an expert application, verify email, review, submit and check status from Network or My profile |
| `/events`, `/events/explore`, `/events/saved` | Development-only Singapore event discovery, personalised matches, date and topic filters, source details, external registration links and bookmarks. See [event discovery](../../services/socials-service/EXTERNAL_EVENTS.md). |
| `/events/community/[id]`, `/events/going` | Development-only community event details, registration, withdrawal and personal history. A shared event ID survives sign-in, account setup and the first tour. Opening a link never registers the member. Only organisers and confirmed attendees can open private meeting links. |
| `/events/hosting`, `/events/hosting/new`, `/events/hosting/[id]/edit` | Development-only hosting, Singapore-time scheduling, private drafts, attendee lists, registration closure and cancellation. See [Socials hosting](../../services/socials-service/SPEC.md#community-events). |
| `/calendar` | Day, week and month views, connected busy times and incremental session downloads. Development pilots add hosted and confirmed events, tracked job deadlines and active follow-ups. |
| `/settings`, `/settings/<section>` | Settings, with the sidebar swapped for its own menu (**Back to app**, six sections, a plan card and the profile row; a scrolling section strip on phones). **Plan & billing**: plan card, monthly usage, Buy a week and billing. **General**: theme, start page, reduce motion, show Pip and **Give me a tour** (browser choices stay on this browser). **Study & calendar**: Roadmap planning defaults and calendar connections. **Notifications**: bell preferences and news emails. **Privacy & data**: Network visibility, usage analytics and links to saved information. **Account**: photo, display name, password change by emailed code, signed-in devices and account deletion |
| `/career`, `/reviews` | Matching placeholders for existing reserved routes |
| `/login`, `/register` | P09–P16 account screens: email/password, optional Google and LinkedIn side by side (stacked on narrow screens) and email-code verification. Registration asks for the password twice and blocks submit until they match. Email registration needs the [terms and privacy consent](#terms-and-privacy-consent); Google and LinkedIn ask for it after sign-in |
| `/privacy`, `/terms` | Public Privacy Policy and Terms of Service, readable signed out |

Draft names, scores, achievements, applications, contacts and events are replaced
with empty states. Unimplemented service actions do not make API calls or imply a
successful save. Account screens use the implemented Profile account endpoints.

Career chat renders assistant Markdown (bold, headings, lists and code) using
`react-markdown`, with raw HTML and remote images disabled. In-chat activity reflects
observed loading, research and response states; it does not expose model reasoning.
The initial overview includes saved interview stages and explicitly sourced round
counts; unknown counts stay unknown. Chat sends one recent exchange for follow-up
resolution, with backend topic routing and focused retrieval. The completed answer
replaces the activity indicator, and failures keep the composer
draft available for retry. Existing JSON APIs and research polling are unchanged.

The JD chat automatically retries interrupted progress/research reads and temporary
gateway failures with bounded backoff, without resubmitting model tasks. Saved
results and the completion summary update in place when connectivity recovers;
terminal model or authentication errors still require the existing recovery flow.

## Workspace feedback

Save buttons keep their labels while muted. Short confirmations and alerts use the top banner, including new unread notifications detected while the workspace is open. The bell keeps notification history. Clearing items offers Undo for five seconds or until the panel is closed. A failed clear keeps the items available.

The workspace tracks CV processing, evaluation and roadmap operations observed in the current session. Navigation indicators stay visible when you move between workspace pages. Progress checks use existing read APIs and pause in hidden or offline tabs. A background completion banner links back to the relevant page. A full page reload resumes tracking when the source page reads the running operation again.

Profile, Network profile and weekly study settings warn about unsaved changes before following links to other workspace pages or unloading the document.

## Pip's tour

A walkthrough of up to seven steps covering Career Goal, Skills Profile, Evaluation, Roadmap, Home and Pip chats, leaving out those already completed. It starts once, right after a new account finishes onboarding, and can be replayed from `/settings`. See the [tour README](src/features/tour/README.md).

## Terms and privacy consent

The web app displays and submits the version IDs bundled with the text in `src/features/legal/documents.ts`. Profile publishes its current IDs in `auth-config` and rejects stale versions. Keep the text and IDs in sync with Profile’s `app/domain/legal.py`. See the [release checks](../../docs/production.md#changing-the-terms-or-privacy-policy) before changing either document.

Email registration requires both checkboxes. Users can read the documents in dialogs without leaving the form. Opening the dialogs is optional. The news and offers box starts unticked. Google and LinkedIn users who registered without consent are asked to accept after sign-in. When a session reports `legal_acceptance_required`, the workspace or setup is replaced by a screen where users can accept through `POST /api/v1/profile/legal/acceptance`, sign out or delete their account.

## Public career guides

The [guide catalogue](src/features/guides/catalogue.ts) supplies the homepage links, related reading, allowed route parameters and sitemap entries. Each [guide](src/features/guides/types.ts) contains Markdown with inline sources, a fictional brief, a skills comparison, a study week and a practice question with an answer. The homepage reuses the data analyst example.

The server renders the checked-in content with the request’s security nonce. Reading a guide requires no Profile requests, workspace analytics or model calls. Opening registration starts the usual account flow.

To add a guide, verify the Singapore sources, add its typed content to the catalogue and extend [the guide tests](tests/e2e/guides.spec.ts) with the expected URL, source and exercise. Run `npm run test:e2e --workspace apps/frontend -- tests/e2e/guides.spec.ts tests/e2e/seo.spec.ts` from the repository root.

## Usage analytics

`src/features/analytics` loads the self-hosted Umami tracker from `/analytics/script.js`, inside the signed-in workspace only. It loads when `NEXT_PUBLIC_UMAMI_WEBSITE_ID` (read at build time; blank turns analytics off) is set and the account's `analytics_enabled` choice is on.

It records page views, visible time per page (`page-time`), visible time per session (`session-time`, sent every 5 minutes while the tab is visible and when it is hidden or closed), clicks on buttons, links and tabs (with fixed event names), Core Web Vitals and uncaught errors. Before anything is sent, URLs lose their query, hash and ID segments, and text loses the account name, emails and long numbers. `identify` is never used.

After privacy acceptance, the same analytics choice also controls daily account totals in Profile. Only a workspace section, visible seconds and a Buy a week flag go to `POST /api/v1/profile/activity`. Profile checks eligibility again. Direct Premium requests use billing interest independently of analytics. The external form link records a separate waitlist click.

- Code that changes the choice calls `announceAnalyticsChoice(enabled)` from `features/analytics/choice`; `savePrivacySettings` already does.
- Clicks use fixed actions from `src/features/analytics/click-label.ts` or the control type. To distinguish a new action, add a constant `data-analytics` label to that list and the control. Never derive events from visible text, accessible names or user data. Wrap regions that should send no clicks in `data-analytics-ignore`.

## Profile and authentication

`ProfileProvider` in the root layout owns the account, elo session, server auth
mode, profile and load/retry states. Workspace routes withhold private content until
the session is validated. Session credentials use HttpOnly, SameSite=Strict cookies (Secure in production).
Authentication stores a non-secret marker and session generation in `sessionStorage`.
Google credentials are exchanged only during account access. Moving between sign-in and
registration carries the email in memory for at most one minute. Startup removes legacy
email, chat and job description handoffs and persistent employer visit prompts. Logout, expiry and
account changes clear private state and drafts, including other tabs. Normal initial
`pageshow` events preserve drafts; back/forward-cache restores hide private content
until the session and profile are revalidated. Failed logout
stays locally locked and offers retry. Local mode uses explicit synthetic email/password accounts and a captured-email
inbox; Google setup is unnecessary. Its chooser only prefills email. Sign out is available in the sidebar.

The public screens reuse Inter, workspace colours, rounded cards and button styles.
Only a verified-email session can enter setup. The shared guard reads canonical
profile completion: incomplete/legacy profiles go to `/onboarding`, completed users
go to `/dashboard`, and `/profile` remains available for ordinary edits. A partial
save never completes setup; errors remain recoverable. Cross-tab completion hints
trigger server readback rather than trusting a browser flag.

Setup shows status, education path, school, optional course, student year and review
one screen at a time in a clean full-screen layout. The student education-path screen
asks “Where are you studying?” with the caption “Choose your path. Then we’ll help you find your school” before school selection. A persistent bottom progress
bar shows the current step; there is no setup sidebar. Forward/back transitions
use a short fade and vertical slide, with reduced-motion support. Long questions
scroll above the progress footer. X signs out. Student status
and path save together; other new answers save at step boundaries. Changes to
retained education needing context review wait for final confirmation. Saved
answers resume after reload; unsaved typing is discarded, and an empty optional
course may be offered again. Only **Enter elo** completes setup. Employed users also answer separate
workplace and role questions; both are required for new setup completion. The default
workplace dropdown lists company names alphabetically; typing searches the directory.

University search starts with a name and an editable country suggestion from
browser locale/time zone, not verified location. Matching schools are grouped
under country headings with name-only buttons; **Show more schools** extends the
same groups. Unlisted schools can be entered manually. Keyboard focus, responsive
layouts and reduced-motion preferences are supported.

Profile API access uses `src/lib/api/profile.ts`; temporary Career imports use
`src/lib/api/career.ts` through `/api/v1/career` at the gateway. Career source
content stays in the account-scoped Career route provider, never browser storage.
Career chat disables temporary CV attachment while the conversation loads.
**Extract career goal** starts the LangGraph JD workflow. Validated role/skill/condition
information immediately becomes the account's latest goal. The browser stays in chat while the saved goal overview is populated. Saved skills appear in compact expandable cards grouped by importance, with category filters above 12 skills; eligibility, responsibilities and cited research are in collapsible context sections. The starting-point panel becomes a slim banner above the full-width skill grid after confirmation of the current goal revision. It distinguishes available CV skills, a missing CV, saved CVs without available skills, and unavailable status. Its links open the implemented CV workspace without claiming a per-skill assessment. See the [briefing data map and proposed extensions](../../docs/design/career-briefing.md). Research status updates on this page without hiding the extracted goal. **Refine goal** opens guided chat; **Set a new goal** opens fresh JD inputs while preserving the current goal until successful replacement.
The validated JD summary, cited research and follow-up composer open together only after both extraction and research finish. Progress is visible meanwhile.
Unavailable sources produce a retry state; no-findings stays explicit. One current
conversation is loaded from `/api/v1/career/workspace`; there is no session picker. The saved goal overview has a separate explicit confirmation for using the current revision in CV clarification. A new successfully interpreted JD resets that conversation.
Manual changes happen through guided chat. The agent asks for missing details, then
automatically validates and saves the requested fields; users can cancel a pending edit
in chat. The manual form and Apply button are removed. Message keys make retries
idempotent, and the workspace can restore the latest pending question after reload. Research remains distinct from JD requirements and personal skills.
The details panel exposes interview topics, stages, assessments, uncertainty and
source evidence. Ordinary follow-up requests send only session/version, the current
message and at most one recent exchange; the backend retrieves only the relevant
saved fields. Independent questions omit that history from model input.
The extracted-goal chat clears submitted text immediately and keeps the composer
editable while a reply is pending. Replies preserve the next draft; failures restore
the submitted message only when no newer draft exists, with retry available separately.
Recent JD turns are temporary. Reload restores the latest structured goal/research,
not the original JD or a full chat transcript. Exploration uses its own LangGraph
path; choosing a suggested direction makes it current, then generates advisory skills
and research for the same workspace. Setup phases only move forward and a finished
goal stays ready until a new goal or exploration starts; workflow checkpoints still
expire after 24 hours of inactivity.
FastAPI owns validation, resource ownership and database writes. See
[application setup](../../docs/setup.md) for environment and Docker setup.

## Structure

- `src/app/`: file-based routes and shared workspace layout.
- `src/components/layout/`: shared sidebar navigation and workspace frame.
- `src/components/ui/`: icons, headings, empty states and disabled actions.
- `src/features/`: profile logic and feature-specific screen presentation.
- `src/lib/api/`, `src/lib/auth/`: API client and Google identity integration.
- `src/styles/`: draft design tokens, responsive primitives and profile form styling.
- `public/`: public assets only; never uploaded CVs.

See `tests/README.md` for unit, browser and disposable full-stack test commands.

P04–P06 use `PlanningPreferences` and the existing Profile API. See the [Profile service README](../../services/profile-service/README.md) for its endpoints and service rules.

**Edit profile** opens a single-column form directly on `/profile`, with stacked
status, employment and education fields. School search stays collapsed until you
change the school or select a new education path. Clearing the optional course
removes it; only students see a study-year field. Country search uses **All countries**.
**Save changes** uses the versioned Profile PATCH API and returns to the updated
summary after success. Failed saves keep the draft; **Cancel** discards unsaved
changes. `/profile/edit` remains available for direct links and planning preferences.
Reloading `/profile` returns to the saved summary.

The profile dashboard shows the current student year only for Student status, and
workplace/role only for Employed status. Earlier completed accounts may add missing
work details through **Edit profile** without repeating real onboarding.

**Preview onboarding** appears only when the Profile backend reports
`development_tools_enabled=true` (`APP_ENV=development`, including email mode).
The guarded preview starts from empty answers, makes no profile writes and never
resets completion. Exit/finish returns to the profile without signing out.
Production hides the button and redirects direct preview URLs to the profile.

Onboarding uses 75% of desktop viewport width, with mobile gutters. Employment asks
company, role and industry on separate screens. Unemployed users first answer
whether they have worked before; a yes collects last-job details, a no skips to
education. Profile summaries and the single-page editor distinguish previous from
current work. Company/industry suggestions come from Profile reference endpoints;
manual entry works even when the suggestion service is unavailable.

Never-employed unemployed users with a last school answer graduation year immediately after choosing it. The year is saved in education, displayed on My profile and editable in the same single-page form. Explicit no previous education skips this question.

## Session recovery and drafts

Ordinary tab switches and periodic session checks preserve mounted forms and unsent CV/Career drafts. Temporary validation failures offer retry; authentication expiry, revocation, sign-out and account changes clear private state. There is no five-minute inactivity lock or forced refresh policy. Unsent drafts remain in React memory, so explicit browser refresh, browser/OS tab discard or confirmed navigation may discard them. CV upload/source switches ask before discarding an unsent draft.

When a member sends a coffee chat request, Network saves the submitted question, time, expert and original request ID in the current tab’s `sessionStorage` before sending. After a reload, the same account can use **Check request** and **Retry same request** to get the outcome without creating a second booking. Reloading never resends the request automatically. A definitive reply or sign-out clears the saved request. If browser storage is unavailable, retry only works while the page stays open.

## Docker Fast Refresh

The [development Compose override](../../infrastructure/docker/README.md#hot-reload-during-development)
uses the Dockerfile's `development` target, Next.js dev with Webpack polling,
read-only source mounts and a separate `.next` cache. The gateway forwards the
HMR WebSocket. React edits usually preserve state; edits requiring a full refresh
can reset unsaved inputs. Production uses the existing build/start target.

Career replies reveal word by word after the validated API response arrives. Markdown
headings/lists format the first JD overview; older replies stay fully visible. Users
can choose Show full response, and reduced-motion preferences disable animation.
Token-limit errors, safe request-conflict explanations and a fixed disabled-AI explanation are shown. Other failures keep quiet retry
controls and retained drafts; safe provider diagnostic codes/details remain in Network responses; errors are not copied to the browser console.
The transient JD request key stays in the career session across chat navigation.
Reopening the same pending JD reconnects to its running extraction; different-input
conflicts show a safe explanation instead of only an unexplained Retry button.

Interview research uses provider-neutral progress and summary labels. Original source
links and AI-summary attribution remain visible in research details.

The initial career-goal explanation reports useful interview source coverage. If the
research budget cannot find three distinct useful URLs, it labels the findings as limited.

The overview checks `GET /api/v1/career/context/assessment` for owner-scoped CV availability. Missing, pending, failed and successfully extracted sources remain distinct from a service failure. The link opens the implemented saved-CV review screen. The compatibility status named `evaluated` indicates available extracted skill input; it does not establish mastery, an assessment computation or a readiness score.

Opportunity Intelligence adds five expandable sections beneath the saved goal
cards: interviews, internship experience, career progression/conversion salary, historical conversion rates and company/team culture. Category findings
show original citations, confidence/evidence type, dates, context limitations and
missing fields; summaries select only validated finding refs. Category status
polls independently, retaining successful findings during other failures/refresh.
Whole-report and individual refresh use versioned UUID-idempotent commands.
`?refine=1` sends explicit refinement mode, allowing guided edits before research
finishes; ordinary questions still require interview evidence. Employment type
is shown only when established. No-company employer sections are not applicable.

Career Discovery uses the AI model for direction setting and no CV inputs. Its research
review groups core, specialisation-specific and optional skills, with sample counts,
coverage, qualifications, responsibilities and source links. Research starts only
when the user confirms one of the suggested directions and then saves the goal
automatically.
The initial chat response and composer wait for extraction and complete research;
saved-goal backend APIs remain available during research waits/failures. A
pending chat request's own quota recovery pauses that submission. Wait labels identify
legacy wait state versus current provider cooldown. See the service's
[discovery specification](../../services/career-service/CAREER_DISCOVERY.md).


JD extraction now stays in `/career-goal/chat?source=jd`: observed intake/research steps
are shown in chat, with no provider/tool names or simulated model reasoning. The saved
JD summary and final sourced research summary use word-by-word validated Markdown
(reduced-motion support and Show full response). The Career Goal button explicitly
opens populated cards; ordinary questions and refinement become available after the
combined initial response is ready. The frontend requests `/workspace/summary` after
extraction and research finish, then renders a concise AI overview of the key
points with validated citations and the final line “Ask me anything about this goal set!”
Follow-up fact markers such as `[f1, f3]` also render as source-domain links beside the supported claim.
The summary uses short bullets throughout, including its role overview, rather than an opening paragraph.
Each summary point has inline source-domain links generated by the backend from its
saved-fact references. Plain model text is escaped; URLs and Markdown written by the
model cannot create citations. Saved URLs containing parentheses remain intact.
A saved report loading after workspace completion shows a loading state, never a
spurious Resume research button. Finished partial reports can be summarised with
coverage limits. Report-read and summary retries do not restart completed research. Progress is removed once this answer is ready. Summary retries preserve their
operation key. Follow-up questions stay in the same conversation and can initiate public
web research through the backend model context route; their observed steps disappear
when the cited reply arrives. Public answers do not silently edit the saved goal.
Polling continues while any research category is pending, even after interview completion.
Unrelated document intake shows a fixed career-only scope explanation. Client scope
labels are backed by server validation; private technical diagnostics remain hidden.

Chat follows word-by-word replies while the reader is at the bottom. Scrolling up
pauses following across message and progress updates; **Jump to latest** resumes it.
Saved research findings, interview topics and evidenced process details include
inline domain citations linking to their original URLs. Missing provenance receives
no invented citation. External Markdown source links also display their domain;
internal navigation links retain their labels.

Career clients read goal content from `current.goal`. Progress polling uses `/workspace/progress`
and opportunity `/progress` endpoints; changed versions trigger content loading. Source excerpts
and verified quotes load only when a finding's evidence disclosure opens. Goal edits retain the
current goal ID and use its version. There is no original-content restore action.

Saved goal details in chat remain readable when research fails,
including when AI is disabled. The combined response and composer still require completed
research; the details panel does not present unfinished findings as complete.

Opportunity category notices distinguish irrelevant sources, absent facts, validation
failures and provider failures/timeouts using the backend outcome. Legacy saved
reports without an outcome retain their existing status messages.

The initial chat overview is generated from the saved goal and completed research.
The backend validates its structured points and attaches the saved source links;
the frontend renders the returned wording without paraphrasing it. Detailed
Opportunity Intelligence preserves individual saved findings and their citations.

Explore careers uses the goal-chat layout at `/career-goal/discovery`. Discovery alone
keeps its owner-scoped transcript on the server, permits chat while research runs,
and clears the composer on send without overwriting the next draft. Completed
research for the confirmed direction automatically updates the current goal. See [Career Discovery](../../services/career-service/CAREER_DISCOVERY.md).

## Saved conversational CV review

The CV workspace starts with a skills summary. Upload sits beside the **Your CV** panel, whose CV selector provides preview and explicit baseline selection. **Review CV** opens a full-page conversation; **Your CV summary** provides saved evidence and direct review tools. Users can answer, add context or ask questions in one composer. Ordinary explanations save through validated interpretation; corrections, removals and manual additions retain explicit action cards. Unknown details and skips remain uncertain.

History is stored by CV and resumes after reload, including manual-only conversations with no uploaded CV. Messages are paginated in retained bounded segments. The client does not store CV text in browser storage. Message receipt, interpretation progress and factual save are distinct. Retry retains the original request after an unknown network outcome, and delayed responses cannot update a different displayed CV/account. Older loaded action pages refresh their statuses; full segments expose outstanding work before continuation.

Career remains the single goal authority. The saved goal overview shows whether the current goal/version/selection has been confirmed for CV review. Confirmation is explicit and independent of Career's automatic saving. A changed or replaced goal requires a fresh confirmation; earlier source-bound CV answers remain saved. CV context preserves requirement provenance and alternatives rather than treating unknown eligibility or location as a qualification fact. No second active target editor is required.

Career Discovery keeps one owner-scoped MongoDB chat per account and restores it on
refresh or re-entry behind a resume card. **Start over** asks for confirmation, then
deletes the chat and the current saved goal through `/discoveries/restart`.
Confirmed chats accept follow-up messages in the same session. Unsent drafts remain
in page memory. Opening an empty chat makes no model/search calls; initial load
failures require recovery before sending.

Empty conversations show the fixed Python-supplied introduction, kept separately from
the transcript and excluded from model history. Restored replies appear in full;
new replies use word-by-word reveal with an immediate full-response control and
reduced-motion support. Discovery uses the chat for skill changes and direction
refinements, with no separate review form. Validated Discovery results automatically update the current Career Goal; no chat
save action is required. The goal page polls lightweight progress while visible and
refreshes on tab focus. New research summaries have headings,
grouped bullets, inline citations and a bold closing invitation to ask questions and
refine the goal in this chat.

Career Discovery collects its six topics, including where to work, in a numbered
bundle, omitting topics already answered. Role scope offers “keep it broad”; other
questions end with “You can say unsure.” There is no repeated clarification preface.
Explicit unsure/skip answers count, missing answers do not. The **What Pip knows**
rail shows each answer, “unsure”, or “asking next” for the first missing topic. Once
all seven are covered, Pip suggests three directions; the user researches one or asks
for three more. CV-context acknowledgement stays separate.

## Roadmap adviser

The planner loads the workspace first. A current, idle evaluation with no plan or goal changes lets the active plan or outline open without separate Assessment requests. Setup, settings and evaluation changes use live Assessment reads. Focus and periodic refreshes wait for an outstanding workspace read to finish.

`/roadmap` opens a planner that writes the goal, study settings and repeating blackout days and times as a sentence travelling down a road to a backend-calculated runway and Generate. The chat helper docks beside it on wide screens, guides the user through the required details and fills in the form. Generation runs Assessment if needed and opens a roadmap page led by a to-do list of sessions, viewed by day, week or a monthly calendar of weeks. While it runs, a progress bar appears at once and moves with the stage the service reports (comparing skills, writing the roadmap, fixing schedule-check findings). Previews apply only when accepted. See the [feature README](src/features/roadmap/README.md).

Skills Profile has no manual refresh button: it rechecks saved CVs when the window regains focus or comes back online, and every few seconds while a CV is processing (the review screen keeps a **Check progress** button). Its caveats sit in the **i** tooltip beside the title. Home, Roadmap and Skills Profile read the same `loadSkills` summary, so skill and experience counts match on every page.

Skills Profile shows upload beside the **Your CV** panel. Its CV selector previews
saved CVs and offers persisted titles, Rename, Review CV, View details, Make active
and confirmed deletion. An accepted upload opens the
full-viewport `/cv?review=<cv_id>` screen for processing and guided questions.
**Save and review later** returns to Skills Profile. The named shortcut restores
the saved transcript and current question. **View details** opens the
classified CV directly. Renaming keeps the original filename and evidence intact.


The **Evaluate skills with career goal** banner on Career Goal and Skills Profile (or the open
setup step it points to instead) runs Assessment without generating a roadmap; Assessment also starts an evaluation itself
when its inputs change. Home only reads the saved result and links to Career Goal when none
exists. Pages show only a result computed from the current inputs; while one is loading or
updating, Career Goal and Skills Profile show the Pip processing card instead. CV review offers version-bound goal confirmation in an
expandable inline control. Roadmap refreshes idle source context and labels partial research
without a required checkbox.
Saved manual Profile declarations can support comparison without a selected CV.
Numerical scoring remains unavailable pending rubric approval.

## Redesign alignment — 10 November 2026

Screens follow the "elo — Redesigned Screens" design canvas (sample content only):

- Navigation follows Home, Career Goal, Skills Profile and Roadmap. Network and Calendar
  sit below a divider. The [development switches](../../docs/setup.md#development-events-and-applications)
  enable Search Jobs after Roadmap and Events after Network. Phones put these pages in More.
  [The request proxy](src/proxy.ts) returns HTTP 404 for disabled pages before the workspace
  starts streaming. Each page checks its own switch too.
- Home: dated "Welcome back" hero. While set-up is unfinished it shows the four set-up steps and
  the one step still open; afterwards it shows only the roadmap timeline (milestones, checkpoints, buffer
  to the target date). Below: Today (the day's sessions as a to-do list that ticks tasks done or not done,
  or a done-for-today or rest-day message), This week (sessions done, a missed/planned/done day strip and
  the backlog of missed sessions with a link to reschedule them in the roadmap), Roadmap (days to the
  target date, week n of m, next checkpoint), an empty reserved card and a daily tip or interview question
  taken from saved, cited Career research.
- Career Goal: three tab pages; see the [Career Goal README](src/features/career/README.md).
- Skills Profile: header with counts and the compared goal; your skills as chips (those the
  goal needs first, with level against the role's target; the rest behind Show all skills). A chip opens
  **Talk it through**, a side chat for telling elo about experience that is not on the CV (saved as a Profile
  declaration, with Undo; the level changes when the evaluation is next updated), getting one task that builds
  the skill and adding it to the Roadmap, or setting your own level for a skill elo could not rate. The CV panel
  (CV selector, View details, Refine CV, counts and what elo read) sits beside the upload drop zone, followed by
  a filterable flat list of the experience behind the skills. The comparison appears after Career
  Goal setup finishes without failed tasks. The **Rate on Skills Profile** link on Career Goal
  opens the chat for that skill or sub-skill.
- Roadmap (after generation): the header reads "N days until <target> · Week n of m"; "Add a task" opens the task dialog (name, skills, steps, Done when, notes, and day, time and length in its top bar) that saves through the sessions API; practice-note evidence appears as a mint "Add this to your Skills Profile?" banner with Not now / Add to Skills Profile.
- Roadmap sessions have a Word-like notes page with a toolbar (bold, italic, underline,
  heading, lists, checkbox, choice) that saves automatically; no file uploads.
- Search Jobs only searches on **Find jobs** or **Apply filters**. Opening Filters fetches the available options. Goal suggestions, Recommended and Newest first are available.
- Calendar: intro line, a dark Target date card and a Key in the side rail (study sessions forest, backup-block sessions dashed, interviews blue, deadlines orange, whole blocked-out days hatched) with a link to change study times in Roadmap.
- Pip can open the tracker at `/jobs#saved-jobs`. Saved keeps job links, deadlines and preparation notes. Applications shows history, follow-ups and the difference between a self-report and a local test receipt. Calendar shows deadlines and active follow-ups when Jobs is enabled.

## Browser security

Page responses use a fresh nonce-based Content Security Policy, with inline script
handlers, untrusted scripts, remote images, framing and plugins blocked. Google
Identity Services is explicitly permitted; inline styles remain allowed for the
existing UI and Google button. Nonces require dynamic page rendering and no-store
HTML responses. Production browser source maps are disabled.

API clients use only the same-origin gateway, send `X-Elo-Browser: 1` plus a public
`X-Elo-Session` marker, and reject redirects. The gateway translates a matching
HttpOnly cookie into a bearer for private services. The frontend's `token` context
property is this public marker, never the bearer. Existing bearer-based browser
sessions require sign-in again after this upgrade; their legacy storage is cleared.
Backend ownership checks remain authoritative.

### Roadmap and Calendar responsive checks

Run `npm run test:e2e -- tests/sweep/roadmap-calendar.spec.ts --config playwright.sweep.config.ts`
from this folder for the optional 13-width Chromium sweep. It uses synthetic data,
checks for page overflow and writes screenshots to `test-results/screenshots`.
Set `SWEEP_WIDTHS=375,1024` and `SWEEP_PAGES=week,calendar` for a smaller run.
