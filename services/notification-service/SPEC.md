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

Lists are newest first. Each account keeps its 200 newest notifications. Creating another deletes the oldest beyond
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
  "dedupe_key": "roadmap:week-ready:<roadmap id>:2"
}
```

`action_label` is optional. `dedupe_key` is trimmed, 1–200 characters, and unique per account. Choose a key that
names the event, so retries and repeated emits return the same notification. A unique index enforces this under
concurrent emits. A key is reusable after the user deletes its notification or it falls outside the 200 cap, so
emit once per event rather than on every page load.

Notification does not check that `account_id` exists. Emitters send only an account they already authenticated.

## Account deletion

`DELETE /internal/v1/notifications/account` needs a verified owner bearer, not finished onboarding. It erases every
notification of that account and is safe to repeat. Profile calls it before Assessment during account deletion.

## Storage

`elo_notification.notifications` stores one document per notification with its owner and `dedupe_key`. Indexes:
`(owner, created_at desc)`, unique `(owner, dedupe_key)` and `(owner, section)`.

Requests are limited to 64 KiB in the service and 2 KiB at the gateway.
