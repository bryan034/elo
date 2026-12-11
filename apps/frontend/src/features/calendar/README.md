# calendar

Calendar shows Day, Week and Month views of saved dates. It reads only; sessions are completed on the Roadmap page.

- **Live**: scheduled roadmap sessions, checkpoints and the target date (Roadmap service), job dates from the current goal (Career service) and saved-job deadlines (Jobs service, only with the `jobs` feature flag on). Preferred and backup study availability is not drawn; before the first week is planned the calendar shows no study sessions.
- The heading shows the viewed day, week range or month. Week and Day show this week's completed study time against its planned time.
- Week view folds empty hours around the week's sessions; "Show the full day" expands it. Choosing a day or session shows it in the side panel, which links to the task in Roadmap (`/roadmap?view=day&date=&task=`).
- Month view shows each day's study total, checkpoints and up to two entries with a "+N more" line. Weeks that need Premium are locked as in Roadmap.
- In Day view, choosing a session opens its task popup over that day in Roadmap, and **Open in Roadmap** opens the day. The side panel lists the next day with unfinished sessions. Milestones are not shown on the calendar.
- **Add sessions to my calendar (.ics)** downloads upcoming timed sessions as a one-time file in the roadmap's time zone. It does not sync.
