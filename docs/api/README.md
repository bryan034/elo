# API overview

The browser sends API requests through the gateway. Each prefix belongs to the
service below. Its README groups endpoints by capability or Jira story.
Browser requests use HttpOnly session cookies with matching public tab markers
and custom headers at the gateway; private service calls retain owner bearers.

| Main prefix | What it leads to | Service folder | Status |
|---|---|---|---|
| `/api/v1/admin/access`, `/admin/` | Workspace membership, admin setup, sign-in, password recovery and authenticator replacement, analytics, active account lists, verified account directory with creation date and progress filters, user records, team permissions, waitlist grants and owner-managed Premium access by account, email (including before signup) or domain | [Admin portal](../../services/profile-service/README.md#private-admin-portal) | Optional production profile |
| `/api/v1/profile` | Workspace activity, Premium requests, email/password access, verification, password recovery, Stripe Premium and extra roadmap week billing, resumable onboarding, background, education, planning preferences, guided manual skills profiles, profile history, synthetic product feedback and account deletion | [profile-service](../../services/profile-service/README.md) | Available. Product feedback is limited to the opted-in synthetic demo. Billing requires Stripe configuration; payments are off in production and purchase interest is recorded instead. |
| `/api/v1/cv` | Saved CV upload/deletion, extraction, clarification, correction, capability input, merged Skills Profile evidence, guided review and private conversation history | [cv-service](../../services/cv-service/README.md) | Saved upload, selection, interpretation and resumable review available; live models require configuration |
| `/api/v1/career` | Career exploration, temporary JD/CV previews, saved role/skill/condition review, one autosaved goal/chat with deletion and explicit version-bound CV confirmation, LangGraph JD interpretation, advisory skills and public web interview evidence (OpenAI web search); read-only versioned Evaluation inputs; Pip's page-aware helper (weekly planning check-ins, fixed page guides and Free/Premium summaries, answers from live account data, an optional destination, and roadmap task and application-status actions run through Roadmap and Jobs), with saved Pip chats (including those recorded from other screens) and their deletion | [career-service](../../services/career-service/README.md) | Available; external AI/research requires configured provider access |
| `/api/v1/assessments` | On request, Evaluation compares CV and Profile evidence against the goal and interview research. Reads expose freshness, current skill levels, and durable operations. The roadmap Assessment API stays private. | [assessment-service](../../services/assessment-service/README.md) | Available; configured database and model required |
| `/api/v1/roadmaps` | Optional calendar sync, incremental calendar exports, study settings, chat helper and runway, goal alignment, weekly briefs and progress-aware scheduling on demand, timed or anytime tasks, backlog scheduling, checkpoints, self-ratings, Pip's "Check yourself" task quiz with monthly Free usage, progress, and skill points from completed tasks | [roadmap-service](../../services/roadmap-service/README.md) | Available; configured database and model required |
| `/api/v1/jobs` | Singapore search, recommendations, saved links, private application tracking and a gated local test employer | [jobs-service](../../services/jobs-service/README.md) | Live public board reads and self-reports. Synthetic submission is development-only. |
| `/api/v1/socials` | Private and published member profiles, goal matching, expert applications and review, listings, bookmarks, connections, messages, booking, follow-up and reports | [socials-service](../../services/socials-service/README.md) | Premium discovery, open applications |
| `/api/v1/socials/events/external` | Singapore event listings, goal and skill matches and private bookmarks | [socials-service](../../services/socials-service/README.md#external-events-in-development) | Development only |
| `/api/v1/socials/events/community` | Free one-off events, draft management, matching, private registration and Calendar | [socials-service](../../services/socials-service/README.md#community-events-in-development) | Development only |
| `/api/v1/notifications` | In-app notifications for the bell: newest-first list with unread count, mark one or all read, delete one, clear a section or all | [notification-service](../../services/notification-service/README.md) | Live (v1). Services emit through a private token-authenticated route; emitters are not wired yet |
| `/api/v1/dashboard` | Daily, weekly, monthly and whole-roadmap progress | [dashboard-service](../../services/dashboard-service/README.md) | Backend available; frontend integration planned |
| `/api/v1/reviews`, `/api/v1/review-schedules` | Manual or scheduled pace reviews and adaptation preferences | [review-service](../../services/review-service/README.md) | Planned |

Page URLs such as `/profile` and `/roadmap` belong to the frontend. They are not API
endpoints. Private `/internal/v1` routes are not exposed through the gateway. CV uses the
private Career API to clear saved Pip reviews when an owner deletes a CV.

Career discovery chat, direction (more/confirm) and restart routes are implemented under `/api/v1/career/discoveries`; see [Career service](../../services/career-service/README.md).
