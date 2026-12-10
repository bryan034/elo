# layout

`WorkspaceShell` provides a persistent left sidebar on desktop and a Menu button
that expands the same navigation above content on mobile. Links follow the journey:
Home, Career Goal, Skills Profile, Roadmap and Search Jobs (hidden while the `jobs` feature flag is off). Chats & Socials and
Calendar sit below a divider in a second **More** navigation. On mobile a title bar shows the logo and the current
page's name next to Menu. The workspace layout renders the shell outside
`WorkspaceGuard`, so the sidebar stays on screen while the session is checked. Selecting a link closes
the mobile menu; Escape closes it and returns focus to Menu. Nested routes keep
their parent navigation item active. CV review retains its focused full-screen layout.

The sidebar uses `BrandLogo` and the Elo visual tokens in
`src/styles/elo-theme.css`. Profile details and sign-out use the existing Profile
provider. Skills Profile (`/cv`) and Search Jobs (`/jobs`) remain separate destinations.

`WorkspacePip` shows a draggable Pip on every workspace page (arrow keys move it; a drag never opens it).
It can be placed anywhere in the viewport, including every corner; on career chat pages its unmoved default rests above the composer instead of shrinking the travel area.
Clicking Pip opens a side chat (`PipHelperChat`) that asks "What do you need help with?" and offers quick
replies, which navigate without an API call. The header names the current page's area (Career, Roadmap, Skills or Jobs), or Help elsewhere. A typed message goes to `POST /api/v1/career/pip/route`; Pip's
reply is shown and the app navigates to the returned page or chat. For a chat, the message is stored once in
`sessionStorage` (`elo.pip.handoff`, two minutes) and the Pip chat closes: the saved-goal chat sends it, while
the exploration, discovery and roadmap chats pre-fill their composer. The mascot size setting sits in the
chat's settings menu (`⋯`). Escape closes that menu first; Escape or Close then returns focus to Pip.
