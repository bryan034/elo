# calendar

Calendar shows Day, Week and Month views of saved dates. Week and Month can add tasks to the active roadmap. Sessions are completed on the Roadmap page.

- **Live**: scheduled roadmap sessions, checkpoints and the target date (Roadmap service), job dates from the current goal (Career service) and saved-job deadlines (Jobs service, only with the `jobs` feature flag on). Preferred and backup study availability is not drawn; before the first week is planned the calendar shows no study sessions.
- The heading shows the viewed day, week range or month. In Month, the month and year sit between the navigation arrows. Week and Day show this week's completed study time against its planned time.
- Week view draws the whole day and opens scrolled to the hours holding the most sessions. Tiles, blocked-out days and the red now line match the Roadmap week view. Choosing a day or session shows it in the side panel, where a session opens its "Done when" text and links to that day in Roadmap (`/roadmap?view=day&date=`).
- Month view shows each day's study total, checkpoints and up to two entries with a "+N more" line.
- Use **Add task** in Week or Month to open the same New task form as Roadmap. Drag across an empty time slot in Week to set the date, start time and duration. Double-click the background of a date in Month to start a task on that date. Saved tasks appear in both Calendar and Roadmap.
- In Day view, choosing a session opens its task popup over that day in Roadmap. The side panel lists the next day with unfinished sessions. Before a roadmap exists, Day shows an empty schedule and any dated markers. Milestones are not shown on the calendar.
- **Add sessions to my calendar (.ics)** asks the Roadmap service which upcoming timed sessions have not been put in a file yet, then downloads only those in the roadmap's time zone. It sends at most 1000 ids per click, ignores repeat clicks while it works, and downloads nothing when there is nothing new. It does not sync.
- Imported busy times (Roadmap service, `/api/v1/roadmaps/calendars`) draw as "Busy" in Week, Day and the side panel, never with titles. They refresh every minute while the page is open and when it becomes visible again; if the server reports a changed roadmap workspace, sessions reload.
- `CalendarConnections` (`calendar-connections.tsx`) connects Google (popup using `public/calendar-oauth.html`, checked for origin, source window and state) or Apple iCloud (email and app-specific password), picks the calendars to read, optionally one writable calendar to add sessions to, and shows status, refresh and disconnect. It is mounted in the roadmap settings before the recurring study blocks.

Day, Week and Month use [the shared Pip preview](../../../../../docs/design/README.md#locked-sections-of-pips-plan) for generated plan details on locked dates. Manual sessions, job dates and the roadmap target date stay visible, and session links still open the task in Roadmap.
