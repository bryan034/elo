# cv-ingestion

Saved, private CV uploads and effective evidence review for C01–C09. The existing
`/cv` workspace is named **Skills Profile** in navigation and its page heading.
It uploads CVs, extracts potential skills and retains the existing evidence/review
workflow. Search Jobs has its own navigation tab, which also holds application tracking. Target confirmation and gap analysis remain separate. Skill chip outlines use the CV's individual `skill_level` when present, including explicit uncertainty. The side panel shows its level and rationale separately from the goal comparison. Legacy data without individual ratings can still display comparison or self-ratings.

The Skills Profile page has three entry states. With no CV, profile or manual capability it is an
upload-first screen: a full-width drop zone. While the only CV is
still processing and none is active it shows a reading screen (`skills-states.tsx`) with real progress
and the reading steps, plus **Open review** and **Cancel upload**. When a CV is read but its review is unfinished, **Finish your CV review** offers **Start review** or **Continue review** and **Use my CV as written**. **Your review** shows progress from the saved conversation, up to three upcoming topics, and an estimate of 1.5 minutes per remaining topic when available. **Waiting for your review** shows what unlocks. After the selected CV review and Career Goal research are complete, **Your skills are ready to evaluate** appears above the main card on Skills Profile and Career Goal. **Evaluate skills** starts the run and opens **Pip is evaluating your skills**. Once the evaluation is current and a roadmap is ready to generate, **Your roadmap is ready to be generated** appears in the same slot. Both banners stay visible until the workflow advances. While **Your skills are ready to evaluate** shows, the page lists the person’s own skills with no comparison to the goal: no targets, goal-only skills, goal skill breakdowns or goal coverage. A skill’s side panel adds **From your review** when the backend holds a note for it.
Unfinished-review states take precedence; a failed evaluation shows the overview with an **Evaluate again** action. The skills list includes standalone declarations and those attached to the listed CV only.

The page reads the merged CV, chat and manual evidence from `GET /api/v1/cv/skills`. Scores based on assumed levels carry an estimate label.

`resume-preview.tsx` coordinates the policy, saved CVs, explicit selection and
recoverable upload/processing states. Upload opens guided review immediately and
shows progress until the first question is ready. `cv-conversation.tsx` saves the
conversation for later. The Skills Profile banner shows the current Career Goal
and how many goal skills the active CV covers. **Upload new CV** scrolls to the
upload panel and moves keyboard focus there.

While Pip is working, Send queues the submitted text for the current conversation.
Later edits stay in the composer. Clearing the draft cancels the queue.

The **Your CV** panel ("What elo read") is the one place to switch, make active, rename, delete or review CVs. With two or more saved CVs its selector opens a keyboard-accessible menu of saved CVs (upload date and review state, a tick on the CV shown, **Make active** on ready non-active CVs); with one CV it is a plain line. Choosing a non-active CV previews it: the panel summary and **Experience behind your skills** switch to that CV while skills and analysis keep using the active CV until **Make active**. Below the selector sit **View details**, **Review CV** (**Refine CV** once reviewed), **Download CV**, **Rename** and **Delete CV**, then experience, skill and goal-coverage counts and short notes on top categories, strongest evidence and goal skills not found. **View details** opens a read-only results page for that CV (`extracted-results.tsx`): skills by category or by where they came from (CV, added, removed or skipped in review), a detail panel for the selected skill, and the experiences found. **Upload a new CV** sits beside it as a compact drop zone; Free accounts see their monthly upload allowance (from `upload_allowance` in `GET /api/v1/cv/policy`) and an **Upgrade to Premium** action that starts Stripe checkout. Once the month's upload is used, **Choose CV file**, dropping a file and **Re-upload this source** open the Premium dialog instead of uploading.

**Download CV** fetches the original PDF or DOCX of the CV shown using the current session. New files stay private until the CV or account is deleted. Older files keep their original expiry. When the original is unavailable, the panel still offers the saved extraction and review.

The CV service automatically activates a new CV when its first extraction finishes and no newer CV is ready. The
active CV is identified separately from the CV currently being
reviewed, including when filenames repeat. Failed or expired originals offer source
resupply, which sends the original CV ID/version; changed bytes require a separate
new upload. **Delete CV** is
available for each loaded saved file, including failed/processing uploads. It asks
for explicit confirmation identifying the source and retained historical copies.
Deletion removes that source's original/evidence/history and CV chat, clears its
selection without a fallback, and releases quota after backend cleanup. Manual
capabilities and existing analysis/roadmap snapshots remain. Failed/ambiguous
responses preserve the mutation identity; conflicts refresh versions for review.
Deleting the viewed source clears its private review/chat/resupply drafts and
invalidates in-flight reads so an old response cannot restore it.

## Saved conversation

The review screen has a white header (logo, **Review your CV**, saved status) and a **Topics** rail: topics covered, a segmented bar (forest = done, mint = current), the percentage reviewed (or how many were reviewed and skipped) and each topic marked Done, Now · question *n* of 3, Up next or Skipped · CV used as written. Each open topic has **Skip**, confirmed inline; a skipped topic has **Review**; **Skip all remaining** sits beside the Topics heading. On phone widths the topic list is hidden, so the composer's **Skip this topic** shortcut, confirmed in the chat, is the way to skip there. The other reply shortcuts (**Skip this question**, **I didn't do this**, **Not sure**) send at once, and all shortcuts are hidden while Pip processes a message. The question being asked sits in a forest-outlined bubble with its topic, its position and up to four points the answer can cover; **Why this question?** shows the reason elo gives. Pip replies to each answer before the next question, and a topic moves on only after both of its questions are answered or skipped ([backend rules](../../../../../services/cv-service/INTERVIEW.md#topic-skips-question-format-and-topic-completion)); the user's messages are green-tinted. When every topic is covered, a **Your CV review is complete** card lists what was added, corrected and removed (read from saved conversation actions) with **View Skills Profile** and **Generate roadmap**.

The conversation opens or resumes a CV-owned server record for the viewed CV. A compact header identifies the reviewed file
and the confirmed Career target. An upload starts basic guided questions after extraction
when the review screen is open. **Review CV** can start or resume a saved CV.
Users may answer naturally, add context, ask a side question or propose a correction
at any time. **Skip this question** leaves the current detail uncertain. Skills
Profile review automatically asks a follow-up or moves to the next topic.
The current topic remains visible when an explanation interrupts it. Voice input is
not part of this version; Career target editing remains on Career Goal.

Messages and interpretation outcomes are separate. Accepted messages clear the
composer. Review shows a processing status while pending actions poll saved state;
the next draft stays editable, and Send waits for the saved turn to finish.
The CV summary refreshes when the server revision changes. Save feedback comes from action states, not a
model's claim to have saved. Explicit corrections and manual additions use compact
Save/Cancel cards. Ambiguous source references and matching capabilities require an
explicit choice. Failed actions can be retried individually; stale proposals cannot
write over newer sources. The backend owns routing, validation and factual updates.

History is paginated, with earlier segments available read-only. Full segments offer
continuation while retaining previous messages. Conversation revisions are separate
from CV evidence versions. Unsent text stays in memory and is retained on recoverable
errors; interrupted sends reuse their request identity. The UI never puts transcript
or CV content into browser storage. Account/token changes abort the conversation and
clear private drafts; changing the viewed CV warns before discarding unsent input.

Conversation controls retain keyboard focus, offer Enter/Shift+Enter input, announce
status without re-announcing the transcript, and keep the composer visible beneath
the scrollable history on mobile. Long input is rejected visibly without truncation.

## Requests and drafts

`src/lib/api/cv.ts` validates responses, authenticates requests, bounds network waits
and forwards expiry to the existing Profile session boundary. Account/token changes
unmount private state and abort requests. Drafts stay in page memory; navigation
warns before discarding them. No CV content is written to browser storage. Ready
review refresh runs when returning to the window or reconnecting as well as through
the explicit refresh action. Existing editors retain their drafts and original
write versions, requiring review before saving over changed facts. There is no new
idle timeout. Queued/processing files poll saved state. FastAPI owns all domain interpretation,
ownership, file validation and persistence.

The shared workspace session boundary also preserves chat and selected-upload drafts when switching tabs or recovering
from a temporary authentication-service outage. Private content is hidden and
interaction is blocked until validation succeeds. Retry does not refresh the page;
there is no idle timeout. Actual expiry, logout and account changes clear drafts.

See the [CV service](../../../../../services/cv-service/README.md),
[API contract](../../../../../contracts/api/cv.yaml) and
[frontend tests](../../../tests/README.md). Synthetic mocked API tests demonstrate
UI behavior; they do not establish real model extraction accuracy.

## Summary-first Skills Profile

The full-screen CV chat gives the conversation at least 70% of the screen height.

Entry now shows `skills-profile-summary.tsx`: header, how the pages connect, then `skills-overview.tsx`
(skills as chips; "Show fewer" lists only skills that count towards the goal, first and with level against target, and "Show all skills" adds the rest; a skill counts when it is a goal skill, one of the smaller skills a goal skill breaks down into (its learning items), or linked to one by the saved evaluation (`profile_skills`), the same rule as the Career Goal breakdown (`features/assessment/goal-breakdown.ts`); goal skills and smaller skills the person has no evidence for appear with a dotted outline; and the shared **Pip** side chat in
`features/assessment/talk-it-through.tsx`, built from the same parts as the Roadmap chat (`components/ui/side-chat.tsx`) and docked to the right like it: it first shows that skill's saved conversation from `GET /assessments/skills/chat`, so it is still there after closing or reloading; the person talks with elo about the skill through `POST /assessments/skills/chat`, which explains the saved level from its judgement and sources; when they describe new experience, elo's restatement of it is saved to the Skills Profile and only that skill is re-judged through `POST /assessments/skills/reevaluate`; a failed save offers **Try saving again** instead of resending the message; a goal skill with sub-skills has a **Rate skill** button that opens the same chat for the whole skill, lists its sub-skills and asks the person to explain them, then saves the restatement to every sub-skill and re-judges them together through `POST /assessments/skills/reevaluate-group`, so the skill's level is the importance-weighted level of its sub-skills; each sub-skill chip can still be rated on its own), the CV card with the upload panel, and experience by kind.
Until the comparison (the saved snapshot or the full reads, see [assessment](../assessment/README.md)), the skill list and the goal are read, the page shows one **Loading your skills profile…** placeholder, so it opens straight on the screen those reads choose.
Skills combine CV skills, skills described in chat and manually added capabilities (`skill-cards.tsx`).
The backend assigns categories (`skill_groups` on each response) and
the frontend only displays them; a skill missing from the map shows under Other skills.
Experience, then the
upload form and saved CVs, follow below, with links to jump between sections.
Upload supports drag/drop as well as
keyboard file selection. An accepted upload opens the guided review with progress
and recovery controls. A fresh review starts automatically once extraction is ready
and the review is open.
The named shortcut returns to the same CV. **View details** opens the
classified results without starting a review. Upload leaves the analysis selection explicit.

CV review uses `purpose: skills_profile`. Backend field selection,
semantic evidence checking and source-bound interpretation drive their questions.
The summary has explicit Save profile / Save to Skills Profile actions; partial profiles
retain uncertainty. Leaving a review preserves an unsent chat draft in page
memory. An upload/source switch retains the existing discard-confirmation behavior.
The Skills Profile page has no chat-only skill intake, correction editor or manual
capability form; skills come from an uploaded CV and its review.

## CV titles and full-page review

CV titles use CV-owned optional `display_name` metadata, falling back to the original
`file_name` for existing uploads. `PATCH /api/v1/cv/{cv_id}/title` is authenticated,
owner/version checked and idempotent. Titles are trimmed, bounded to 200 characters
and reject control characters. Renaming preserves original files, evidence versions,
source identity and review history; processing and failed CVs can also be renamed.

Review CV opens `/cv?review=<cv_id>` as a full-viewport review screen, hiding the
workspace sidebar, upload/library and summary.
The transcript scrolls above the composer. **Save and review later** returns to Skills
Profile. Submitted answers and the current question restore from the saved
conversation. Unsent text remains in page memory. Native browser back and direct
reload restore the corresponding view. Baseline selection is a separate action.
The library retains pagination and bounded internal scrolling on mobile.

The upload panel and CV library share the same desktop row height, while only the
library contents scroll. On mobile they stack with independent natural/bounded heights.
After an upload is accepted, `/cv?review=<cv_id>` opens immediately with processing,
retry and failure states. Processing and guided review survive reload. An older
review link containing `uploaded=1` also opens guided review. **View details**
and the completed review’s **Review profile** action open `/cv?cv=<cv_id>`, which
restores the results page directly on reload; its back link returns to the Skills Profile.

Review evidence can contain multiple distinct facts in the same field. Rendering
uses complete fact identities and labels personal/shared attribution, retaining
all values and quotes through updates.

The most recent ready upload is made the active CV automatically (once per upload, no warning; a failed or still-processing newest CV is skipped until ready), so **Make active** is only needed to go back to an older CV. **Make active** warns when the current `effective_version` does not match
`profile_reviewed_effective_version`. The warning explains that AI interpretation
may infer skills or experience inaccurately when any roles or responsibilities are
not clearly stated in the CV, so the baseline may not reflect current skills,
and asks whether to continue. Cancel preserves the baseline; a saved review of the
current effective version avoids the warning. Later evidence changes require review
again. This is guidance, not a new backend restriction on source selection.

## Agent-led uploaded-CV interview

Uploaded-CV review resumes persistent interview progress from the CV service.
Reopening an active review restores its current question. A paused review offers
**Continue review**. A completed review offers **Review profile**, which opens the
classified results. A segmented progress bar counts experience and project topics.
A topic whose section failed extraction validation is highlighted yellow in the sidebar
with a "Warning · could not be verified" label, and a summary above the list says how
many sections need explaining, which stays visible when the list is hidden on small
screens. The same sections carry a "Warning · unverified" pill and note in the extracted
review, with their extracted text kept. The chat says again, once, that the section is
better explained there. Follow-up questions stay in the same topic. Processing and failed evidence updates
offer explicit retry. Agent questions, evidence updates and stopping
decisions are backend-owned. Chat displays source-specific skill estimates as
conversation-based judgments, while the summary exposes structured roles,
responsibilities, skill evidence and unresolved/partial details with their quotes.
Manual-only intake retains its existing Profile-owned flow. See the
[CV interview harness](../../../../../services/cv-service/INTERVIEW.md).

Manual intake uses the same progress display with its four background areas as topics.

Upload preparation shows the saved CV task checklist alongside Pip. The existing
three-second status poll supplies the task order, labels, and statuses. The Skills
Profile uses the same dark progress card as Career Goal. On failure, the
checklist keeps completed tasks visible, switches to static Pip, and offers to
retry the failed task when the API permits it.

Interview progress stays visible through answer submission and follow-ups. A topic
counts as covered when the backend publishes a question for another topic, or
finishes the review. Answering a single question, skipping a detail or pausing does
not complete the current topic. Ordinary answers preserve completed-topic progress;
explicit source corrections/re-extraction can reopen affected topics.

Assistant review replies and estimate explanations hide opaque internal source
references, including previously saved replies. Experience titles remain visible;
structured source IDs, original saved messages and literal user text are retained.
The backend prompt also keeps IDs out of visible prose.

Uploaded-CV project and job topics have a backend-enforced maximum of two questions each, normally
clarifying only material ambiguities after using the CV’s known facts. Scope,
personal responsibilities and confidence are possible areas, not mandatory prompts.
The agent asks fewer only when nothing material is left to ask. Confidence is shown
as self-reported information, not assessed proficiency. Evidence/fact/answer IDs
are removed from delivered assistant prose as well as legacy display; structured
backend references and original user messages remain intact.

Review can finish without questions when CV context is clear, or after one answer
resolves an ownership ambiguity. Missing optional fields and listed skills do not
require users to repeat the CV. Discussed topics remain in progress at completion;
older unvisited optional-only topics can disappear after reconciliation.

Baseline review treats each whole project/experience as one topic, with its own
two-question maximum and no overall topic cap. The saved Skills Profile project
summary displays supported `skill_estimates` returned by CV detail; insufficient-
evidence diagnostics remain backend-only. Questions focus on personal responsibilities and concrete
application/depth/support of the project’s known skills. A clear project description
alone is not the same as an established skill baseline. Internal evidence IDs
remain hidden from the summary and conversation.

Conversation and saved baseline sections omit insufficient-evidence entries,
including stale/legacy server responses, and render no empty estimate section.
The API also filters these entries without deleting internal uncertainty. Questions
use the per-project budget for relevant responsibility/skill gaps instead of filling
every field. Supported skill levels and original user/source text remain visible.

Skip this question leaves its targeted detail uncertain and allows other useful
questions or the next project. After a next-step planning failure with no active
question, Skip and continue defers the current experience, preserves the saved
answer and advances/completes with gaps. It is not offered for unrelated evidence
failures or unknown source focus; ownership uncertainty is not graded as competence.

Skills Profile lists the skills you have with the same category layout and jump links as the saved Career Goal.


Skills Profile shows the shared current Assessment with an explicit comparison
action. Saved manual Profile declarations can be compared without selecting a CV;
a selected incomplete CV still blocks admission. Only evidence actually referenced
by the current result is highlighted, and its component explanations remain visible.
This highlight is not an inferred relevance rating. When the saved comparison has a
`skill_profile` (the model's judgement of each skill from the reviewed CV), the skill
chips use its category, sub-category and relevance colour. The skill panel shows its
competence score against the goal's level, plus its explanation. Older results fall
back to the backend's `skill_groups` and requirement outcomes. Existing CV application
levels remain unchanged.


The page marks its initial API loads with `aria-busy`; navigation helpers wait for
that state before choosing between first-upload and saved-CV layouts. Viewing the
Skills Profile after completing review returns to its summary. Reload uses the selection saved by the CV service. The saved library scrolls internally on desktop and mobile.
