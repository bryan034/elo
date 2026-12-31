# dashboard

Home reads saved data from other services through their APIs and only presents it. A failed service shows its own retry and is never counted as done.

- **Home** shows the next step across Background, Career Goal, Skills Profile, skill evaluation and Roadmap.
  Before a plan is active, an unfinished CV review keeps the user on Skills Profile even if Pip has already found skills.
  Evaluation opens Career Goal. Home offers a retry if the comparison fails to load and waits for a current evaluation before suggesting roadmap generation.
  Today and Skills on track share a row until a target date or plan is available. Wider screens then lead with the roadmap timeline. On desktop, Start session opens the first unfinished task and starts its timer. Individual task links open details without starting the timer.
- **Today first** appears at 600px and below after setup. The first unfinished session leads the page with its own checkbox. The remaining sessions appear below it once each. Start session starts or resumes its timer and opens the Roadmap task. Tapping a task row opens it without starting the timer. The checklist stays in time order, with flexible tasks last, and remains available for undo. A failed checklist save shows an error and Retry directly under the affected task, above the tab bar. Pip opens from the card when enabled. Weekly progress and milestones follow the list.
- **Timeline** shows up to four milestones that have not ended. For Free accounts, consecutive locked milestones share one Pip preview across their columns. If only checkpoints are hidden, one preview sits below the cards.
- **Cards** show today's sessions, this week's progress and backlog, the roadmap timeline, and skill progress. Ticking a session uses Roadmap's `POST /planner/tasks/status` with the workspace version and a mutation ID. Each checkbox responds immediately. Home applies writes in order, updates the dashboard from each confirmed workspace and restores a failed checkbox with Retry.
- **Checkpoints** in the hero and Roadmap card open the checkpoint's date in Roadmap Today. On Free, checkpoints after the current calendar month appear blurred and have no link.
- **Skills on track** shows the share of goal skills on track and up to three skills at each end of the ranking by percentage of target reached. Each row shows the current level and target. Ranking uses skills with a target; unrated skills count as level 0, and ties put essential skills first.
- **Derived figures** (`home-data.ts`): today's tasks, the week's progress and the next checkpoint come from the roadmap's sessions. Missed sessions are the ones Roadmap marks as missed; the week is behind while any remain, ahead when a later session is already done, and otherwise on target. Nothing is stored separately.
- Not implemented: reminders when applications open. Daily, weekly and monthly progress views (`/api/v1/dashboard`) are not used by the frontend.

`lib/api/workspace-summary.ts` holds the read-only loaders, shared with Search Jobs, Network and Calendar & Events. Daily, weekly and monthly progress views are not implemented.
