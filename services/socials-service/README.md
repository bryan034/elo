# Socials service

Network with an Expert lets onboarded members apply to host coffee chats.
Premium members can discover experts and use credits for bookings. Socials owns applications, review, listings,
availability, bookings, pilot credits, prep, notes and reports. Profile
verifies sessions and work email. Career supplies the current goal for matching.

All routes below are under `/api/v1/socials`.

## Apply to host chats

- `GET /expert-application/status` returns only the signed-in member's status.
- `GET /expert-application` returns their application and skill choices.
- `PUT /expert-application` saves a draft or revises a declined application.
- `POST /expert-application/work-email/code` requests a code at the saved work address.
- `POST /expert-application/work-email/verify` confirms the latest code.
- `POST /expert-application/submit` submits the reviewed version with adult attestation.

## Member and expert workspace

- `GET /workspace` returns access, credits, recommendations, private bookmarks, connections, inbound requests and own bookings.
  Discovery uses up to three role, skill and field matches for the current goal.
  The single booking suggestion still requires an open slot.
- `PUT /experts/{expert_id}/saved` sets a private bookmark for the signed-in member.
- `POST /experts/{expert_id}/connection` requests a connection or withdraws a pending request.
- `POST /connections/{connection_id}/decision` lets the assigned expert accept or decline.
- `GET /experts/{expert_id}/slots` returns bookable times and durations.
- `POST /bookings` requests a chat and reserves one credit per 30 minutes.
- `GET /expert/requests` lists the signed-in expert's pending and accepted bookings.
- `POST /bookings/{booking_id}/decision` accepts a pending request with an HTTPS meeting link or declines it and returns the held credits.
- `POST /bookings/{booking_id}/reports` records a participant's report.

## Expert inbox

- `GET /expert/listing` reads the assigned expert's listing, skills, weekly time and version.
- `PUT /expert/listing` edits their public bio, experience and discussion skills.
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

The Docker stack configures no operators, so these actions are unavailable there. Configured operators can open **Review applications** in Network with an Expert. Applicants can follow their review and revise a decline from **My profile**.

- `GET /operator/expert-applications` lists up to 100 pending applications.
- `GET /operator/expert-applications/{account_id}` returns the private review details.
- `POST /operator/expert-applications/{account_id}/decision` approves or declines the reviewed version.
- `PUT /operator/members/{member_id}/access` controls the operator hold and grants chat credits.
- `PUT /operator/experts/{expert_id}` creates or updates a curated expert.
- `POST /operator/experts/{expert_id}/slots` publishes an appointment window.
- `GET /operator/reports` returns up to 100 recent reports for review.

See the [pilot specification](SPEC.md) for operator payloads and booking rules
and the [OpenAPI contract](../../contracts/api/socials.yaml) for schemas.
Paid credits, in-person meetings, and CV sharing are planned.

## Account deletion

Private `DELETE /internal/v1/socials/account` erases the owner's listing, application,
credits, connections, messages and reports. Other members' upcoming chats with a
departed expert are cancelled and refunded, and the expert's name and link removed.
