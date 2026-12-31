# Notification service

Stores in-app notifications for the bell. Each notification belongs to one Profile account and links to a page in
elo. The browser lists, reads and clears its own notifications. Other services create them through a private,
token-guarded route. Status: Live (v1). Roadmap and Socials send notifications; see the [specification](SPEC.md#emitters).

[Event notices](SPEC.md#event-notices) appear only while event hosting is enabled in development.

## Read and manage notifications

These routes need a verified Profile session with finished onboarding.

- `GET /api/v1/notifications?limit=<1..100>` returns the newest notifications first (default 50) and the unread count. Pass the last notification ID as the before parameter to continue to older items.
- `GET /api/v1/notifications/unread-count` returns only the unread count.
- `POST /api/v1/notifications/{id}/read` marks one notification read. Repeating it keeps the first read time; an unknown ID returns 404.
- `POST /api/v1/notifications/read-all` marks every unread notification read.
- `DELETE /api/v1/notifications/{id}` deletes one notification. Deleting a missing one also returns 204.
- `DELETE /api/v1/notifications?section=<section>` clears one section, or every notification when `section` is omitted.

## Notification preferences

- `GET /api/v1/notifications/preferences` reads which kinds of notification the account receives (all on by default).
- `PUT /api/v1/notifications/preferences` turns kinds on or off: week ready, missed sessions, Pip replies, direct
  messages, message previews and coffee chats.

## Create a notification (private)

- `POST /internal/v1/notifications` creates a notification for an account, once per `dedupe_key`. It accepts only the
  `X-Notification-Token` service token. An optional `kind` that the owner turned off returns 204 and stores nothing.

## Account deletion

Private `DELETE /internal/v1/notifications/account` erases the owner's notifications and preferences. Profile calls it during account
deletion.

See the [specification](SPEC.md) for the service token, payload rules and limits, and the
[OpenAPI contract](../../contracts/api/notification.yaml) for schemas.
