# layout

When discovery or hosting is enabled in development, **Events** appears between Network and Calendar on desktop and in the phone's More sheet. The shared Events navigation shows only the routes enabled for that build. On phones up to 600px wide, Events, Jobs, Settings and the Roadmap prerequisites move the Pip launcher to the top bar so that it stays clear of the content. Hiding Pip also hides this launcher.

`WorkspaceShell` provides a persistent left sidebar on desktop. At 820px and below it shows a compact top bar
and a bottom tab bar instead. Sidebar links follow the journey:
Home, Career Goal, Skills Profile, Roadmap and Search Jobs (hidden while the `jobs` feature flag is off). Network and
Calendar follow in a second **More** navigation, followed by **Pip chats** (marked with Pip’s avatar): a disclosure that
lists past chats (`GET /api/v1/career/pip/chats`, newest first), grouped by day, in a window that fills the sidebar down to the profile card, with loading, empty
and retry states. Besides the mascot’s chats it lists the skill rating and practice, roadmap, career goal, goal
refinement, discovery, CV review, Check yourself and Ask Pip task chats, which each screen reports with `recordPipChat`.
If a history update fails, the workspace shows a brief notice without the message or error details. The list
reloads when opened and after a chat is saved; choosing a chat closes the phone’s More sheet and opens it in Pip’s side chat
without leaving the page. The list ends with a note that chats are kept for 3 months after the last message. The workspace layout renders the shell outside
`WorkspaceGuard`, so the sidebar stays on screen while the session is checked. Nested routes keep
their parent navigation item active. The workspace uses shared navigation and account styles on every route.
Browser titles identify the destination without including account or CV details. CV review retains its focused full-screen layout.

On phones the top bar holds the elo mark, the page name and a profile link; the name stays out of sight while the
page's own `h1` is on screen (`useBarTitle`). The tab bar holds the first four journey pages and **More**, which
opens a bottom sheet (`MoreSheet`) with the remaining pages (Search Jobs when its flag is on, Network with an
Expert, Calendar), Pip chats, Settings, the profile row and Sign out. Escape, the backdrop, Close or a link closes
it. Focus stays inside while it is open and returns to More. Expanding the window to desktop width closes
the sheet and moves focus to the current sidebar entry.

A **Settings** link with a gear icon sits at the bottom of the sidebar, above the profile card, styled like the other links (hidden while the `settings` feature flag is off). On `/settings` pages the sidebar swaps its app links for **Back to app**, the Settings sections and a plan card, keeping the profile row. At 820px and below, all six Settings links appear in a grid above the current section. The profile row and top bar show the Network profile photo, or the display name's first letter in capitals.

The sidebar uses `BrandLogo` and the Elo visual tokens in
`src/styles/elo-theme.css`. Profile details and sign-out use the existing Profile
provider. Skills Profile (`/cv`) and Search Jobs (`/jobs`) remain separate destinations.

`WorkspacePip` provides the workspace chat and a draggable Pip launcher (arrow keys move it and a drag never opens it).
On desktop it can be placed anywhere in the viewport, including every corner; on career chat pages its unmoved default rests above the composer instead of shrinking the travel area.
At 820px and below it is a small fixed launcher above the tab bar, is hidden on full-screen chats, and offers no size setting; side chats open as bottom sheets at 600px and below.
On Home at 600px and below after setup, the Today card replaces the floating launcher. It respects the same visibility setting. Opening Pip on a phone focuses Close and keeps the covered workspace inert. Closing the sheet returns focus to the launcher on the current page.
Clicking Pip opens a side chat (`PipHelperChat`) that asks "What do you need help with?" and offers quick
replies. Career goal, roadmap, skills and job shortcuts navigate directly. Expert questions use the same routing API as typed messages. The header shows **Online** for a new chat, then the chat's title once Pip answers. A typed message goes to `POST /api/v1/career/pip/route`, with the
`chat_id` on follow-ups; Pip's reply is shown with a button for the returned page or chat.

- **Roadmap:** **Open Roadmap** (also for **Plan my roadmap**) goes to `/roadmap` and keeps the side chat and its
  conversation; accepting a roadmap offer also sends its handoff as the next message. A reply for the
  `roadmap_adviser_chat` target makes the Roadmap page reload.
- **Career goal and discovery chats:** Pip keeps the message in memory for a single handoff within two minutes.
  The saved-goal chat sends it and the exploration and discovery chats pre-fill their composer.
  Reloading or ending the session discards undelivered messages.
- **Network** links to individual tabs, including when Pip opens on the same page. The browser
  checks Socials for current recommendations and application status. Profile and Message buttons open the
  selected expert and close Pip. No message or request is sent. Pip omits networking query parameters
  from the page context. Saved chats keep the general destination and refresh the most recent match on open.
- **Upgrade to Premium** opens the Premium comparison dialog from fresh and saved replies, including on the Billing page.

Closing Pip ends the conversation on screen; opening Pip again starts a new one. A past chat of any kind loads from
`GET /api/v1/career/pip/chats/{chat_id}` and continues in place; one from another screen also offers a button to its page.

Only one docked side chat shows at a time: opening Pip closes the Roadmap adviser and the skill chat, and opening
either of those closes Pip. The sidebar, Pip and those chats talk through the window events in `pip-chat-events.ts`.
**New chat** and the mascot size setting (Medium by default, on every page) sit in the chat's settings menu (`⋯`). Escape closes that menu first; Escape,
Close or a right swipe then returns focus to Pip.
