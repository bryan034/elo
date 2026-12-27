# Career Goal

`/career-goal` shows the route chooser (`goal-chooser.tsx`) when the account has no
goal and for **Set a new goal** (`?new=1`). Its two cards open the job-description
intake at `/career-goal/job-description` and Career Discovery at
`/career-goal/discovery`. Legacy `/career-goal?job_url=…` links redirect to the intake
with the URL prefilled, and `?explore=1` still opens `/career-goal/chat`.

Career Discovery keeps one chat per account. Opening a saved chat with messages shows
a resume card (last exchange, topics covered out of 6, whether directions were
suggested) with **Continue chat** and **Start over**. Sent messages and structured
progress live in Career's owner-scoped MongoDB records; the browser does not persist
private chat content. Restored messages appear in full. Unsent drafts remain in page
memory.

An account with no conversation sees the Python introduction and an editable composer.
Its first message creates the chat with `consent=true`. Opening the chat makes no
model or search calls. The right rail, **What Pip knows**, shows the six topics from
`decision.understanding` (field/role, interest, other interests, avoids, preferences and
where to work) and a research card. Career stage is no longer asked: the service takes it
from the onboarding profile, and `career_stage` stays in the API types because the
schema still carries it. Once all topics are covered, Pip suggests three directions as
equal-height cards across the full width of the transcript (stacked when the transcript
is narrow). Each card shows its explanation and a **Typical work** list as short bullets
(`direction-bullets.ts` splits sentences, `;` and `, and` clauses, at most three per
list), with **Research this** pinned to the bottom. **Research this** calls
`directions/confirm` and **Suggest 3 more** calls `directions/more`.

After a direction is chosen, the transcript shows a shared processing card
(`discovery-research-progress.tsx`, `ProcessingCard`) in place of the old rail card.
`session.stage` maps to six steps: Plan the research, Find job listings (one subtask per
place from `location_coverage`, with listings analysed), Check listings, Read
requirements, Combine findings and Build your career goal. Earlier steps show done and
the current step active; subtasks inside an active step are indicative, as the service
reports only the stage. When `research_round` is 2, the card says Pip is fixing issues
from the first pass. A rate-limit pause shows inside the card. The card keeps the
reassurance that the reader can leave the page; the failed-state notice remains as a
fallback. Research runs only after a direction is confirmed and
saves the goal automatically; there is no publish or review step. **Start over**
confirms, then calls `/discoveries/restart` with the current goal's id and selection
version, deleting both the chat and the saved goal. Career Goal reads the latest
fields on navigation, polls for background changes while visible, and refreshes on
tab focus. The separate CV-context acknowledgement remains explicit and version-bound.

New research summaries use Markdown headings, grouped bullet lists, inline sources,
learning priorities and coverage limitations. The final invitation to ask questions
and refine the goal in this chat is bold.

Career Discovery reveals assistant chat replies word by word after the validated
response arrives. Readers can choose **Show full response** to reveal it immediately;
reduced-motion preferences show the complete answer. Existing replies stay visible
while new replies appear, and scrolling follows new text only while the reader is
at the bottom. This is a display animation, not provider streaming.

`career-goal.tsx` keeps paste, URL and document previews in page memory. The
account/token key clears previews and pending requests when the signed-in account
changes. Leaving the page warns about unsaved inputs.

See the [Career service](../../../../../services/career-service/README.md) and
[contract](../../../../../contracts/api/career.yaml).

Failed URL previews offer direct paste/upload actions that switch input methods without discarding existing drafts.

The saved-goal chat keeps submitted questions and earlier replies visible after a
failed answer. Retry fills the original question's reply without adding a duplicate
question or replacing a newer composer draft. Errors explain validation failures,
incomplete responses, timeouts or service problems in plain language and keep the
retry control; raw provider diagnostics stay out of the transcript. This history
remains in page memory and is not restored after leaving or reloading the page.

JD chat retries interrupted operation-status, workspace-progress and saved-research
reads with bounded backoff (up to five attempts). A lost connection or temporary
gateway error no longer ends polling immediately while backend tasks keep running.
Workspace/research read retries show a reconnecting notice and retain observed
progress; successful reads resume the normal updates and completion summary without
refreshing the page. Only reads are retried: questions/JDs are not resubmitted.
Authentication failures and terminal model/validation errors retain the existing
recovery controls. Leaving the chat aborts outstanding reads and retry timers.

The JD chat stays mounted after its temporary input is cleared, including when an
older workspace read is still pending. Research reads continue for pending/running
categories even in a finished historical snapshot, and reload when the workspace
phase changes. Completion automatically starts the summary operation and displays
the goal conversation without a page refresh. When the saved research has findings, Pip's
first message is the findings cards (`goal-findings.tsx`): What you’ll do (up to five duties,
full width), Interview process (full width), then Company culture, Career progression, Intake &
conversion (role-specific findings first, otherwise labelled company-wide), Pay and General
sentiment, in two columns where they pair. Cards in a row are equal height and their links sit on
the same line. Each section shows at most three points, spread across its topics; work-life
balance findings are not shown. Each point carries numbered superscript citations that link to one
Sources list at the end of the cards, and keeps its scope tag (for example Related role) beside the
text. Skills are not shown here; they live on the Career Goal page. Pay shows intern and
full-time pay for internships and only the role's pay otherwise, labelled an estimate unless the
figure is high-confidence and specific to the role. For internships, intern pay is listed first and a missing figure says it was not found. Only sections with saved data appear; duties and the interview process start expanded and cards
side by side open together. A closing message then points to the Career Goal page. Failed
research, or research without findings, shows the summary reply instead. The setup card renders the task statuses and details Career returns. The active task stays in progress during a provider cooldown. The checklist disappears once the summary arrives.

Career chats give the conversation at least 70% of the screen height, on any screen size. Short screens scroll the page rather than shrinking it.

The saved-goal overview is a dark header (role, facts, a ring of skills by importance, Refine goal / Set a new goal), a line showing how Career Goal, Skills Profile and Roadmap feed each other, the three goal pages as one pill-shaped tab group, and **Skills needed**: every skill under its category, most important first, with the person's level against the role's target (the tick), filters for Ready / Getting there / To build / Not rated, **Chat with Pip** and **See evidence** per skill. Opening a skill also says why it has its numbers: why the target was set (what the employer expects, up to two things people reported about the skill with their source, and why elo rated it that level, labelled job description, role research or elo's estimate; hidden when the evaluation set a different target) and the evaluation's explanation for the person's level. Under each skill, "Your skills that count" lists every Skills Profile skill that counts towards it (same skill, one of its parts, or linked by the evaluation) and "Breaks down into" lists its smaller skills (learning items), marking the ones the person already has; the Skills Profile uses the same links. A yellow chip warns when the roadmap ends after the job's start date. Levels come from the saved evaluation (`demonstrated_score` against `required_score`), shown as level / target on skills, sub-skill rows and sub-skill chips; a skill with sub-skills but no saved level shows its sub-skills' weighted average (equal weights when the goal gives none). Every "Not rated" has an info button whose popover links to the Skills Profile to rate it. Categories come from
`current.skill_groups`. Importance (Required, Preferred and so on) is a label on each
row, most important first, with any level the job states.

The JD chat exposes saved role/skill/date details immediately after extraction,
including while public research is running. API-boundary checks reject malformed
nested responses before rendering; the combined summary waits for the linked
research snapshot, while chat remains available. `SavedGoal.job_dates` retains the canonical sourced-date shape.

The saved-goal composer accepts messages during extraction, research, summary
generation and an outstanding reply. A page-memory queue sends one turn at a time
after goal saving, incorporating preceding replies and the latest goal version.
Failed turns retain their own retry receipt and do not block following messages.
Retrying preserves any newer unsent draft. Queued turns and transcript are lost on
reload/navigation; failed or incomplete research is never presented as completed.

## Skills needed and skills you have

The saved goal lists the skills a role needs by the backend's categories, with jump links, importance tags and a count per category. When `GET /assessments/current` returns a fresh comparison, each skill also shows its result: in your profile, covered by an alternative, partly in your profile, not clear yet, or to build. The frontend never starts a comparison; Assessment starts one itself once the goal is set, the selected CV's review is finished (or saved Profile declarations exist without a CV) and research is no longer running. While the [comparison](../assessment/README.md) loads for the first time or updates because the goal or its research changed, the Skills needed view shows the Pip processing card ("Updating your skills evaluation") instead of skill rows; CV, evidence, daily and single-skill updates keep the saved levels in place; when no run can start, skills stay unmarked. The page shows no evaluation, confirmation or failed-research banners. A scored skill shows its planning estimate, "You: about X / 10 · role needs about Y / 10", the model's explanation and, under **From your Skills Profile**, the profile skills it was linked to. A result reflects saved evidence, not proficiency, and missing proof is never shown as a gap.


Have / Partial / Gap / Unknown reflect its current evidence outcomes;
satisfied OR alternatives keep their own label. Stale or mismatched goal revisions
receive no skill markings. The Career API binds explicit goal confirmation to a
specific revision. The current guided Skills Profile review works without a
confirmed goal and does not display the inline confirmation card.

## Redesigned Career Goal pages — 10 November 2026

Career Goal has three tab pages sharing one dark goal header (role, plain metadata with icons,
Refine goal and Set a new goal): **Skills needed** (`/career-goal`), **Interview preparation**
(`/career-goal/interview`) and **About the role** (`/career-goal/role`).

- Skills needed groups skills by the Skills Profile taxonomy, most important group first.
  Importance is shown by colour (Essential, covering required and preferred skills, or Nice to have) and marked when elo
  inferred it. Each row shows the Assessment rubric v1 planning estimate when the comparison
  scored it (10 means your evidence meets the level the role states), otherwise its Have,
  Partial, Gap or Unknown status. Expanding a skill shows why it matters, its importance
  source, the competence bar and the "What you need" learning items. Job-description quotes
  are not shown in skill cards. Long lists start with ten skills.
- Interview preparation and About the role (`opportunity-intelligence.tsx`, components in
  `research-brief.tsx`) share numbered citations, the Conflicting reports tag and one
  disclaimer ("Pip can get details wrong, so check the sources").
  Both tabs render saved category findings from `/goals/{id}/opportunity-research` directly,
  including available findings while research runs. Neither requests a separate brief or condenses
  the findings for display; About the role summarises only the saved goal's requirements and duties. The backend may shorten overlong round names once as described below. Both headers show the research date and source count.
  Neither tab has a research-start or refresh action. Existing saved findings work without regeneration.
- Requirements and duties come condensed from `/goals/{id}/role-summary` (up to five bullets each with bold key
  terms), requested once per goal version. Until it is ready, or if it fails, the saved text shows verbatim.
  Both lists show three items, then "Show N more requirements" or "Show N more duties".
- About the role (`role-research.tsx`, styles in `role-story.css`) reads as a story in chapters, each
  with its large forest-green title beside its content and a sticky **Sections** list: **Getting in** (the saved goal's
  requirements as bullets), **Your day-to-day** (duties numbered from 1, then projects), **The people around you** (mentorship, team culture,
  management, company culture), **The pace** (intern hours, company hours, benefits), **What it pays**
  (internships show **Intern pay** and **Full-time pay** side by side, saying when one was not found; other roles show only **Pay range**) and **What comes next** (conversion rate, past cohorts, full-time route,
  career path, offer acceptance). Each topic is a labelled row listing its original findings as
  bullets with citations and qualifiers inline. Findings in one conflict group sit side by side as "One report" and
  "Another report". In the pay and next chapters, a finding whose text already bolds a figure containing
  a number also shows that figure large above the full finding (a bolded phrase without a number stays
  in its row); nothing is parsed or invented. Chapters without
  content are hidden and missing topics are not listed. Findings with `found_via: pip` carry a
  **Found when you asked Pip** tag. **Sources** follows the chapters.
- Interview preparation (`interview-research.tsx`): **What to expect** opens with the number of
  reported rounds and the API's cited one-line `overview` of findings without a round. The rounds
  follow as linked boxes, each with its number, title, the API's format `tags` as chips and its
  cited-key-term `summary` (or the first saved "What happens" finding when there is none), then
  timing flags showing only the time: **Duration** (the story's `duration`, else a predicted
  `round_duration`) and, except for the last round, **Next round** (the round's first `wait`
  finding, else a predicted `round_gap`). Clicking a box scrolls smoothly to its section (instantly
  with reduced motion) and keeps that box selected until another is clicked. Each round section
  repeats the same timings under its title, with citations for reported waits.
  Below, the API's `interview_story` is told as numbered sections along a pole: one per round,
  then **How it felt** (candidate experience) and **Sources**, numbered in sequence. Each round
  shows **What happens**, **What they ask** and **How to prepare** as numbered, labelled rows with
  the saved findings verbatim, their citations and qualifiers: questions as quote cards, the other
  beats as bullet points; a beat with no findings is labelled rather than filled. Findings without
  a round appear as sections only when no rounds are reported, as one **Interview process**
  section. A sticky **Sections** list mirrors the numbering. A static pole runs behind the numbered circles. Display titles come from the API
  (`round_titles`, 1–3 words); missing topics are not listed.
- Interview predictions come from `/goals/{id}/interview-prep`. When it reports `missing` and the
  interview research has settled, the tab requests it once with the goal's `expected_version`; a
  `researching` result is re-read after research settles. Failures show nothing extra. Predicted
  questions appear under **Likely questions** in bold with a **Prepare:** line (similar interviews keep
  citations for their known sources), three to a row when the story is wide enough and one when it is not or
  Pip's chat is open; predicted topics
  follow **How to prepare**; headline predictions sit under **What to expect**. Predicted items carry
  no tag; predicted questions use dashed cards, and they replace a round's empty text.
- Findings where sources disagree carry **Conflicting reports**. A settled section with no data is hidden.
- Sources are listed 1..N in first-cited reading order, three at first ("Show all N sources").
  Citation numbers are assigned from each tab's saved source IDs without changing findings.
  `research-findings.tsx` shares the safe bold-text rendering, provenance labels and citation mapping.
  A citation chip expands the list if needed, scrolls to its source and briefly highlights it.

As soon as **Extract career goal** is pressed, Career Goal (`career-goal.tsx`) replaces the form
with the dark **Skills needed** card. The card uses the task list returned by the async JD operation. The draft and idempotency key stay in memory for navigation and retries.
After the service accepts a request, the tab stores only the account ID, operation ID and start time
in `sessionStorage` for up to two hours. Returning to Career Goal polls the accepted operation and
opens the conversation on success. Reloading before acceptance loses the draft. If a request fails
after a full reload, check the saved goal before re-entering the description. Signing out clears
the pending operation reference. Once saved, the goal conversation
(`job-review-chat.tsx`) shows the same screen while the role is researched and the summary is
prepared, then the evaluation progress screen. These full-screen states belong to setup runs only: a JD
import in this session (or `?source=jd`), research still running when the page opens, and failed setup
tasks that need a retry. Opening any other saved goal goes straight to the conversation, which loads in
place, shows saved findings without waiting for the summary, and starts at the top with **Jump to latest**;
sending a message follows the latest reply again. On the skills overview, the workspace checklist or evaluation progress card replaces the
skill chart, filters, and list until the work finishes. Research expands into five category tasks.
A retry preserves completed categories and runs the remaining work.
In a setup run, the chat and composer open once the summary is ready. Refinement (`?refine=1`) opens the chat directly. An empty workspace shows the route to add a goal.

Skill rows show a current-position marker and a labelled 10/10 goal endpoint before expansion. Details separate the evidence level from the stricter role target, show estimate confidence and target-source links, and explain that 10/10 satisfies this specific role’s goal. Only 10 receives the target-met band. Old rubric comparisons are stale until explicitly evaluated again.
