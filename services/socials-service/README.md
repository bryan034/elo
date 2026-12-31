# Socials service

Network with an Expert lets onboarded members publish a profile, apply to host coffee chats and, with Premium,
discover members and experts, message them and book chats. Socials owns member profiles, applications, review,
listings, availability, connections, messages, bookings, prep, notes and reports. Profile verifies sessions and
expert email. Career supplies the current goal for matching. Socials notifies the other party of a coffee chat
request, an accepted chat and a new message through Notification.

All routes below are under `/api/v1/socials`.

## External events in development

- `GET /events/external` lists current Singapore events with source links, feed status and the owner's bookmarks. Use `?personalise=true` to rank them against the current goal and Skills Profile.
- `PUT /events/external/{event_id}/saved` sets a private bookmark. Registration happens on the organiser's site.

Both routes require `APP_ENV=development` and `ELO_EVENT_DISCOVERY=true`. See [provider access, refresh and matching](EXTERNAL_EVENTS.md) and the [development contract](../../contracts/api/socials-external-events.yaml).

## Community events in development

With `APP_ENV=development` and `ELO_EVENT_HOSTING=true`, verified onboarded members on either plan
can host free one-off events. Networking holds still apply. See the [event contract](../../contracts/api/socials-community.yaml)
and [registration rules](SPEC.md#community-events).

- `GET /events/community` lists discoverable events. With discovery enabled, `?personalise=true` also provides match scores and reasons. `POST` saves a private draft or publishes an event.
- `GET /events/community/hosting`, `/events/community/going` and `/events/community/calendar` read the caller's events.
- `GET /events/community/{event_id}` returns details for the caller. `PUT` edits an event the caller hosts. `DELETE` with the current `expected_version` query parameter discards a private draft.
- `POST /events/community/{event_id}/status` publishes a draft, closes registration or cancels an event.
- `POST /events/community/{event_id}/registration` confirms or withdraws the caller's seat.
- `GET /events/community/{event_id}/attendees` lists names and registration times for the organiser.

## Apply to host chats

- `GET /expert-application/status` returns only the signed-in member's status.
- `GET /expert-application` returns their application and skill choices.
- `PUT /expert-application` saves a draft or revises a declined application.
- `POST /expert-application/work-email/code` requests a code at the saved work address.
- `POST /expert-application/work-email/verify` confirms the latest code.
- `POST /expert-application/submit` submits the reviewed version with adult attestation.

## Member profile

- `GET /profile` returns the signed-in member's profile, creating a private empty one on first read.
- `PUT /profile` saves headline, experience, photo and visibility with `expected_version`. Publishing needs `adult_attested`.

## Member and expert workspace

- `GET /workspace` returns access, expert recommendations, published members whose experience matches the current goal,
  saved and connected members, private bookmarks, connections, inbound requests and own bookings.
  Expert discovery uses up to three role, skill and field matches for the current goal.
  The single booking suggestion still requires an open slot.
- `PUT /experts/{expert_id}/saved` sets a private bookmark. The ID can be an expert or a `member_` profile ID.
- `POST /experts/{expert_id}/connection` requests a connection or withdraws a pending request. The ID can be an expert or a `member_` profile ID.
- `POST /connections/{connection_id}/decision` lets the recipient, an assigned expert or a published member, accept or decline.
- `GET /experts/{expert_id}/slots` returns bookable times and durations.
- `POST /bookings` requests a chat in an offered slot and duration.
- `GET /expert/requests` lists the signed-in expert's pending and accepted bookings.
- `POST /bookings/{booking_id}/decision` accepts a pending request with an HTTPS meeting link or declines it and releases the window.
- `POST /bookings/{booking_id}/reports` records a participant's report.

## Expert inbox

- `GET /expert/listing` reads the assigned expert's listing, skills, weekly time and version.
- `PUT /expert/listing` edits their public bio, experience and discussion skills, including up to five skills in total with their own custom skills (two words at most).
- `PUT /expert/availability` pauses or resumes requests and sets an optional weekly coffee chat in Singapore time.

## Private messages

- `GET /conversations` lists the viewer’s conversations, latest messages and unread flags.
- `GET /conversations/{connection_id}/messages` returns the latest 40 messages. Pass the oldest message ID as `before` for earlier messages.
- `POST /conversations/{connection_id}/messages` sends an introduction or a reply.
- `POST /conversations/{connection_id}/read` marks received message IDs as read.

## Roadmap follow-up

- `GET /agenda` returns the member's confirmed chat times and follow-up.
- `PATCH /bookings/{booking_id}/follow-up` updates the member's private prep and notes.

## Pilot operations

Application review is open to verified login emails listed in `SOCIALS_REVIEWER_EMAILS`. Reviewers can open **Review applications** in Network with an Expert. Applicants can follow their review and revise a decline from **My profile**. The other routes need an account ID in `SOCIALS_OPERATOR_ACCOUNT_IDS`, which the Docker stack does not set, so they are unavailable there.

- `GET /operator/expert-applications` lists up to 100 pending applications. Reviewer.
- `GET /operator/expert-applications/{account_id}` returns the private review details. Reviewer.
- `POST /operator/expert-applications/{account_id}/decision` approves or declines the reviewed version. Reviewer.
- `PUT /operator/members/{member_id}/access` pauses or restores a member's networking access.
- `PUT /operator/experts/{expert_id}` creates or updates a curated expert.
- `POST /operator/experts/{expert_id}/slots` publishes an appointment window.
- `GET /operator/reports` returns up to 100 recent reports for review.

See the [pilot specification](SPEC.md) for operator payloads and booking rules
and the [OpenAPI contract](../../contracts/api/socials.yaml) for schemas.
In-person coffee chats and CV sharing are planned.

## Development view-as

Only when `APP_ENV=development`, `GET`/`PUT /api/v1/socials/dev/role` read and set a `member`, `expert` or `reviewer` view for the caller: `expert` adds one sample verified listing, `reviewer` grants the review queue. Excluded from OpenAPI and absent otherwise.

## Account deletion

Private `DELETE /internal/v1/socials/account` erases the owner's member profile and photo, listing, application,
bookings, connections, messages, reports, external event bookmarks, hosted events and registrations. Other members' upcoming chats with a
departed expert are cancelled, and the expert's name and link removed.
