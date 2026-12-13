# dashboard

Home reads saved data from other services through their APIs and only presents it. A failed service shows its own retry and is never counted as done.

- **Hero**: until Background (Profile), Career goal (Career), Skills profile (Profile and CV) and Roadmap (Roadmap) all hold data it shows the open step; then only the roadmap timeline, with one row of up to four milestone cards that have not ended. For Free accounts, consecutive locked milestones share one Pip preview across their columns; if only checkpoints are hidden, one preview sits below the cards.
- **Cards** show today's sessions, this week's progress and backlog, the roadmap timeline, and skill progress. Ticking a session uses Roadmap's `POST /planner/tasks/status` with the workspace version and a mutation ID.
- **Checkpoints** in the hero and Roadmap card open the checkpoint's date in Roadmap Today. On Free, checkpoints after the current calendar month appear blurred and have no link.
- **Skills on track** shows the share of goal skills on track and up to three skills at each end of the ranking by percentage of target reached. Each row shows the current level and target. Ranking uses skills with a target; unrated skills count as level 0, and ties put essential skills first.
- **Derived figures** (`home-data.ts`): today's tasks, the week's progress and the next checkpoint come from the roadmap's sessions. Missed sessions are the ones Roadmap marks as missed; the week is behind while any remain, ahead when a later session is already done, and otherwise on target. Nothing is stored separately.
- Not implemented: reminders when applications open. Daily, weekly and monthly progress views (`/api/v1/dashboard`) are not used by the frontend.

`lib/api/workspace-summary.ts` holds the read-only loaders, shared with Search Jobs, Network with an Expert and Calendar & Events. Daily, weekly and monthly progress views are not implemented.
