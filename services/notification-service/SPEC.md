# Notification service specification

## Owner identity

Every notification belongs to a Profile account `id`: the `id` field of `GET /api/v1/profile/auth/session`, a UUID
string. Socials and the other services use the same value as their owner key. Public routes take it from the verified
session. Services that create notifications send it as `account_id`.

## Notification

| Field | Rules |
|---|---|
| `id` | Opaque string assigned by the service |
| `section` | One of `roadmap`, `network`, `pip_chats`, `calendar`, `skills_profile`, `career_goal` |
| `title` | Trimmed, 1–120 characters |
| `body` | Trimmed, 0–400 characters |
| `action_label` | Trimmed, 1–40 characters, or `null` |
| `link` | In-app path of at most 300 characters. It starts with a single `/` and has no scheme, host, backslash, whitespace or control characters |
| `created_at` | UTC time the service stored it |
| `read_at` | UTC time it was first read, or `null` |

Lists are newest first. The before parameter continues after an owner-scoped notification ID, using the ID to break timestamp ties. A missing or unavailable anchor returns 404. Each account keeps its 200 newest notifications. Creating another deletes the oldest beyond
the cap, read or unread.

## Public routes

Routes under `/api/v1/notifications` validate the bearer through Profile and need a verified session with finished
onboarding, as Socials does. Every action is scoped to the session's account. Another account's notification behaves
as if it does not exist: reading it returns 404 and deleting it changes nothing.

Reading is idempotent and keeps the first `read_at`. Deleting one notification or clearing a section succeeds even
when nothing matches. Unknown sections and limits outside 1–100 return 422.

## Service create route

`POST /internal/v1/notifications` is private. The gateway blocks `/internal/` and never forwards it.

Authentication uses only the `X-Notification-Token` header, compared in constant time with
`NOTIFICATION_INTERNAL_TOKEN`. Owner bearers are not accepted here and the token works on no other route.

| Situation | Response |
|---|---|
| `NOTIFICATION_INTERNAL_TOKEN` blank or unset | 503 `internal_disabled` for every call |
| Header missing or different | 401 `internal_token` |
| New `(account_id, dedupe_key)` | 201 with the stored notification |
| Existing `(account_id, dedupe_key)` | 200 with the stored notification, unchanged |
| The owner turned that `kind` off | 204 with no body; nothing is stored |
| Event link with hosting disabled | 204 with no body. The notice is discarded. |
| Invalid or unknown fields | 422 `validation` |

Request body, with unknown fields rejected:

```json
{
  "account_id": "<Profile account id>",
  "section": "roadmap",
  "title": "Week 2 is ready",
  "body": "Your next week of study is planned.",
  "action_label": "Open roadmap",
  "link": "/roadmap",
  "dedupe_key": "roadmap:week-ready:<roadmap id>:2",
  "kind": "week_ready"
}
```

`action_label` is optional. `dedupe_key` is trimmed, 1–200 characters, and unique per account. Choose a key that
names the event, so retries and repeated emits return the same notification. A unique index enforces this under
concurrent emits. A key is reusable after the user deletes its notification or it falls outside the 200 cap, so
emit once per event rather than on every page load.

Notification does not check that `account_id` exists. Emitters send only an account they already authenticated.

## Preferences

`GET /api/v1/notifications/preferences` returns six on/off choices for the session's account, all on until changed.
`PUT` saves any non-empty subset; unknown fields, `null` and non-booleans return 422. Preferences live in
`notification_preferences`, one document per account, and are erased with the account.

The optional `kind` on the create route ties a notification to a preference. Notices without a `kind` have no preference check. The hosting switch still applies to event links.

| `kind` | Preference |
|---|---|
| `week_ready` | `week_ready` |
| `missed_sessions` | `missed_sessions` |
| `pip_reply` | `pip_replies` |
| `chat_requested`, `chat_accepted` | `coffee_chats` |
| `direct_message` | `direct_messages`; with `message_previews` off the body becomes "Open the conversation to read it." |

## Emitters

| Service | Event | Recipient | Kind | Section | Link | Dedupe key |
|---|---|---|---|---|---|---|
| Roadmap | First or next week planned in the background (not a revision) | Owner | `week_ready` | `roadmap` | `/roadmap?view=week&date=<first date>` | `roadmap:week-ready:<outline id>:<week start>` |
| Roadmap | Adviser chat reply saved by the background worker | Owner | `pip_reply` | `pip_chats` | `/roadmap?chat=1` | `roadmap:adviser-reply:<reply message id>` |
| Roadmap | Workspace read finds missed sessions; once a week at 1, 5, 10 and 20 | Owner | `missed_sessions` | `roadmap` | `/roadmap?view=backlog` | `roadmap:backlog:<outline id>:<week start>:<step>` |
| Socials | Coffee chat requested | Expert | `chat_requested` | `network` | `/chats-socials?tab=expert` | `socials:booking-requested:<booking id>` |
| Socials | Coffee chat accepted | Requesting member | `chat_accepted` | `network` | `/chats-socials?tab=coffee#booking-<booking id>` | `socials:booking-accepted:<booking id>` |
| Socials | New direct message | The other participant | `direct_message` | `network` | `/chats-socials?tab=messages&thread=<connection id>` | `socials:message:<message id>` |
| Socials (development) | Event registration or withdrawal | Organiser and member | None | `network` | `/events/community/<event id>` | `socials:event:<event id>:<action>:<mutation id>` |
| Socials (development) | Event edits and cancellations | Confirmed attendees | None | `network` | `/events/community/<event id>` | `socials:event:<event id>:<action>:<mutation id>` |
| Socials (development) | Organiser account deleted or network access paused or restored | Confirmed attendees | None | `network` | `/events/going` | `socials:event:<event id>:<deleted, paused or restored>:<mutation id>` |

Emitters send after the change is saved, with a 2-second timeout and no retries or redirects. A 204 for a muted kind counts as sent. A blank token sends
nothing, and a failure is logged without personal data. Previews of replies and messages are cut to 140 characters.
Career sends nothing: Pip helper replies are produced inside the user's own request.

## Event notices

Socials and Notification both require `APP_ENV=development` and `ELO_EVENT_HOSTING=true` for community event notices.
When hosting is off, Notification ignores incoming notices with a link to `/events` or its subpages.
Existing event notices stay out of the bell, unread counts and pagination. Read and clear actions affect
only visible notices. Enabling hosting again restores any retained notices with their previous read state.
The 200-item retention limit and account deletion still cover all notices.

## Account deletion

`DELETE /internal/v1/notifications/account` needs a verified owner bearer, not finished onboarding. It erases every
notification of that account and is safe to repeat. Profile calls it before Assessment during account deletion.

## Storage

`elo_notification.notifications` stores one document per notification with its owner and `dedupe_key`. Indexes:
`(owner, created_at desc)`, unique `(owner, dedupe_key)` and `(owner, section)`.

Requests are limited to 64 KiB in the service and 2 KiB at the gateway.
