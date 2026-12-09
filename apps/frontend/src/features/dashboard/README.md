# dashboard

Home reads saved data from other services through their APIs and only presents it. A failed service shows its own retry and is never counted as done.

- **Hero**: until Background (Profile), Career goal (Career), Skills profile (Profile and CV) and Roadmap (Roadmap) all hold data it shows the open step; then only the roadmap timeline.
- **Cards**: Today (the day's sessions as a to-do list; ticking one uses Roadmap's `POST /planner/tasks/status` with the workspace version and a mutation id, and a finished or empty day says so), This week (sessions done this week and the backlog of missed sessions, linking to the roadmap's day view to reschedule them), Roadmap (days to target, a timeline from the plan start to the target with a numbered tick per checkpoint, week, next upcoming checkpoint), and Skills on track (goal skills you already have, the next three to strengthen with level / target, or a prompt to upload your skills while the profile is empty).
- **Derived figures** (`home-data.ts`): today's tasks, the week's progress and the next checkpoint come from the roadmap's sessions. Missed sessions are the ones Roadmap marks as missed; the week is behind while any remain, ahead when a later session is already done, and otherwise on target. Nothing is stored separately.
- Not implemented: reminders when applications open. Daily, weekly and monthly progress views (`/api/v1/dashboard`) are not used by the frontend.

`lib/api/workspace-summary.ts` holds the read-only loaders, shared with Search Jobs, Chats & Socials and Calendar & Events. Daily, weekly and monthly progress views are not implemented.
