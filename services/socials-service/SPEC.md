# Network with an Expert

The [external events specification](EXTERNAL_EVENTS.md) covers development-only discovery, provider access,
ranking and saved events. Its authorisation is independent of the Premium expert directory.

## Pilot setup

The service reads pilot operators' Profile account IDs from
`SOCIALS_OPERATOR_ACCOUNT_IDS`. The Docker configuration does not set it, so
operator actions other than application review are unavailable in the Docker
stack. Reviewers are set separately with `SOCIALS_REVIEWER_EMAILS` (see
Application review). Each operator, reviewer, expert, and member uses a verified Profile session and completes
onboarding. Send API calls through the gateway under `/api/v1/socials`.

1. Approve an application as described below or create a curated expert with
   `PUT /operator/experts/{expert_id}`. Supply an
   `account_id`, `name`, `role`, `field`, and `organisation`. Optional
   `aliases` support Career goal matching. Supply `linkedin_url` when a
   verified public profile is available. Set `active: false` to remove the
   expert from the directory. The account assignment is fixed and the
   expert can still see existing pending and accepted bookings.
2. Publish a window with `POST /operator/experts/{expert_id}/slots`.
   Supply a fresh UUID as `mutation_id`, an offset-aware ISO date and time
   as `starts_at`, and `durations` such as `[30, 60]`. The maximum
   advertised duration defines the exclusive window for that expert.
   Times sit on the minute and fit within one Singapore day. Keep the UUID
   on retries so the same window is returned.
3. Pause or restore a member's networking access with
   `PUT /operator/members/{member_id}/access`. Supply a fresh UUID as
   `mutation_id` and `enabled`. `enabled: false` pauses access even for a
   Premium member, and `enabled: true` restores it. Retry the same change with
   the same UUID. The response reports `locked` or `enabled` and never grants
   Premium.
4. Assign an operator to check `GET /operator/reports`. Each entry identifies
   the booking, reporter account, reason, and submission time. Follow up with
   the people involved through your existing support process.

## Access

Socials checks the effective plan in Profile on every authenticated request.
Premium members can browse without an invitation. An explicit operator hold
still takes precedence. A Free member sees a locked workspace without
directory or recommendation data. Browsing, starting requests, saving and
booking need Premium and return HTTP 402 with `premium_required` otherwise.
A Free member who has published a profile can still receive, accept and reply
to inbound peer requests. Existing bookings, follow-up, reports, applications
and hosting remain accessible after a downgrade.

## Apply with the existing account

Any verified, onboarded member can apply even if bookings are locked. Applying
or becoming an expert does not grant booking access or Premium.
The owner-only `GET /expert-application/status` and the workspace's
`expert_application_status` distinguish `none`, `draft`, `submitted`,
`approved`, `declined`, `listed` (active curated expert) and `inactive`.
The status route does not query Career. Existing assignments retain their
inbox, including when the operator hides a listing from the directory.

Each write sends a fresh UUID `mutation_id` and the `expected_version` returned
by the last read. Repeat the same request ID and body after a lost response.
Treat versions as opaque integers. A new application starts from version zero
and receives a fresh version after its first save. Refresh on a stale write.

1. Read `GET /expert-application`. Use the supplied registry of skill IDs
   and names. Save `details` with `PUT /expert-application`. Public fields
   are name, role, field, organisation, years of experience, LinkedIn
   profile (required to submit), a bio (required to submit) and discussion skills: distinct registry
   `skill_ids` plus optional `custom_skills` (one or two words of letters and
   numbers, 24 characters at most, shown on the listing but never used for matching), five in total,
   with at least one to submit. Private fields
   are email, optional qualifications and an optional international
   mobile number for backup chat contact. All private fields can be omitted
   on the first step. The regular Profile is unchanged.
2. Save the email and request `POST /expert-application/work-email/code`.
   Profile validates the address, accepts personal or employer mailboxes and
   controls delivery, expiry and rate limits. Send the returned `challenge_id`
   and six-digit `code` to `POST /expert-application/work-email/verify`.
   Socials calls Profile's private expert-email endpoints with the owner's
   bearer, saved address and verification ID. It stores no code. Changing
   the employer or work address invalidates the challenge and proof.
3. Confirm the saved fields. `POST /expert-application/submit` requires
   a verified email, a LinkedIn profile and `adult_attested: true`. It freezes the submitted
   version. Applicants can revise a declined application with another PUT
   and must submit the revised version explicitly.

## Application review

`SOCIALS_REVIEWER_EMAILS` holds comma-separated emails, trimmed and matched
case-insensitively against the verified login email. Work emails never grant
access. The workspace sets `operator` for these reviewers and the Review
applications tab uses it. The setting grants review only. The other
`/operator/*` routes still require `SOCIALS_OPERATOR_ACCOUNT_IDS`. The queue
`GET /operator/expert-applications` shows up to 100 oldest submissions first,
excluding the operator's own application. It includes no private contact
fields. Read `GET /operator/expert-applications/{account_id}` for review.
Compare the employer, role and the applicant's LinkedIn profile. A verified
mailbox shows control of that address only. The listing's `verified: true`
means elo reviewed the application. The review does not certify employment,
skill level or ownership of the LinkedIn account.

Send the reviewed version and a fresh mutation ID to
`POST /operator/expert-applications/{account_id}/decision`. Use
`decision: approve` to get an `expert_id` for publishing slots. A decline
requires `decision: decline` and a short applicant-facing `reason`. A reviewer
cannot decide their own application. Approval adds an inbox and a verified
listing to the applicant's existing account. An expert can offer weekly
chats or an operator can publish individual windows. The pilot does not pay hosts.

The private `expert_applications` record uses the account ID as its key.
An indexed queue orders submitted snapshots by time and account. One
versioned write records the winning reviewer, decision receipt and, on
approval, a generated listing ID. A retry or the recovery worker completes
an interrupted approval. A new listing starts inactive with a unique
publication ID. Only the matching approved application can activate that
staged listing. Erasure removes the application first and then the listing.
Recovery removes abandoned staged listings and finishes approved ones.
Pausing a listing cancels pending activation. Conflicting decisions fail.
Creating a curated listing reserves the same account key
briefly to prevent a competing application. Existing curated records keep
their IDs and do not receive a verification badge. For curated records,
the operator PUT keeps its replacement behaviour. Omitting the LinkedIn
URL or aliases clears them and omitting `active` sets it to true.
For profiles approved by application, the operator PUT can change visibility
and aliases. It rejects changes to reviewed profile fields and preserves
omitted settings. Editing an approved profile through a new review is
outside this pilot.

The applicant can view private contacts on their application. Authorised
operators can see them on submitted or decided detail reads. The directory,
workspace, review queue and bookings omit them. MongoDB expires abandoned
drafts 30 days after the last save and declined records 30 days after the
decision. Reads discard expired records even before the TTL monitor runs.
Deactivation removes the backup mobile number before hiding an approved
listing. If the second write fails, retry the deactivation. Reactivating a
listing does not restore its old number. Private detail reads also discard
any stale number for an inactive listing.

## Expert inbox and availability

`GET /expert/listing` identifies the listing from the signed-in account.
Only the assigned, active host can write settings, using `expected_version`
and a UUID `mutation_id`. `PUT /expert/listing` updates bio (required), experience and
discussion skills (`skill_ids` and `custom_skills`, five in total, at least one). Custom skills appear in the listing's `skills` with a `custom.` ID. Reviewed identity, organisation, verification and the
private application remain unchanged.

`PUT /expert/availability` sets `accepting` and an optional `weekly` rule.
A pause blocks new requests and hides discovery matches. Existing connections,
pending requests and booked appointments remain available. Set `weekly` to
null to remove the recurring offer. Otherwise send a weekday (Monday 0 through
Sunday 6) and a half-hour start from 00:00 to 23:00 Singapore time. The next
four weekly 30-minute windows are calculated on read. Existing appointments
and manual windows take precedence. Each recurring time has a stable ID and
joins the normal schedule on request. Recovery rechecks the
current offer before claiming an unheld time and honours existing holds.

The directory, the host's listing and both update responses show the saved
Network photo only when the member has turned on discovery. Otherwise,
`expert.photo` is null. Pausing requests does not change photo sharing.
Only `PUT /profile` changes the photo. Hiding a member profile leaves the
expert listing in place.

## Member profiles

`GET /profile` returns the signed-in member's profile and creates a private
empty one on first read. `PUT /profile` replaces it using `expected_version`.
A stale version returns a 409. The body is limited to 768 KiB.

- Headline up to 220 characters and up to 20 experiences. Each needs a role or
  company. Role and company allow 120 characters, dates 80 and description
  1,000.
- The optional photo is a 400 × 400 JPEG data URL. The server validates it and
  re-encodes it without metadata. Other formats and sizes return 422.
- Profiles are private by default. `discoverable: true` requires
  `adult_attested: true`.
- A hidden profile exposes only name and ID to existing connections.
- The owner enters experience. The browser may prefill suggestions from CV's
  `GET /api/v1/cv/network-experience`. Socials never reads CVs.

## Discovery and connections

The workspace returns `members`, `saved_members`, `connected_members` and
`goal_company`. `members` lists published members, excluding the viewer and
active experts, whose experience role or company matches the Career goal,
matching entries first. Member IDs start with `member_` and reuse the
`/experts/{id}/saved`, `/experts/{id}/connection`, connection decision and
conversation routes. Experts stay application-based and are shown separately.

The directory supports search by name, role, organisation, field or skill.
Field and skill filters also include recommended profiles. A bookmark is
private to its Premium member. Each pair has one
connection, independent of bookmarks and coffee chats. Members send a
request with expected version zero, or the current version after withdrawal.
A pending request can be withdrawn by its sender, accepted by its active host
or declined by its assigned host. Declining prevents repeat requests.

For member profiles, a unique unordered account pair covers pending and connected
requests in either direction. A reciprocal invitation returns 409 and the
existing invitation stays in the recipient's inbox. Expert listings remain
separate. On startup, existing connected rows take precedence over pending
rows, with connection ID breaking ties. Duplicate rows are withdrawn and
their message channels retained as for an ordinary withdrawal.

The server derives the sender's display name and both account IDs from the
session and listing. Hosts receive a connection ID and display name. They
never receive bookmarks, member account IDs or career goals. Version checks
reject stale decisions. Replaying the last mutation returns its current
result. Inactive listings and self listings are absent from the member view.

## Private messages

A Premium member can include one introduction with a connection request.
The first send creates a pending request if needed. The recipient can read the
introduction and accept or decline on either plan, so a Free member with a published profile can answer a peer request. Both participants can send
messages after acceptance. A withdrawal closes the conversation. A fresh
request creates a separate channel. Messages require an active assigned
listing, the correct participant and, for the member, current Premium access.

The server determines the sender, time and channel. A unique index limits
introductions to one per channel. A second index deduplicates retries by
channel, sender and mutation ID. Each message contains up to 2,000 characters
of plain text. Messages are paged in groups of 40. The recipient can mark
only received messages as read. The browser checks for changes while visible.
Message content is excluded from the directory, Pip and booking records.

## Expert matching

Members cannot browse their own listings, retrieve their own slots or book
themselves. The directory shows active experts even without open times.
Discovery returns up to three matches, including experts with no bookable
window. The current Career goal supplies the target role, field and distinct
canonical skill IDs. Public roles and aliases match after case and whitespace
normalisation and removal of common seniority prefixes. At least one role,
field or known skill must match. Prioritise role, then shared skill count,
field and availability. The listing ID breaks remaining ties. The existing
single coffee chat recommendation still requires a bookable slot and
prioritises shared skill count before role and field.

The member sees the goal role (up to 160 characters) and an explanation
based on matching skills, role or field. Only the requesting member sees
these results. A missing goal prompts the member to set one. A Career outage
offers retry. Both states preserve the searchable directory.

## Booking, time, and privacy

Adults request an offered time with the slot's current version. Durations are those the slot offers, such as 30 or 60 minutes. A pending
request expires at its scheduled start if the expert has yet to decide.
Accepting needs an HTTPS meeting link. Decline or expiry releases the window. Each command uses a unique mutation ID that binds it to its payload.
Updates check the supplied booking version.

The Mongo wallet document owns access, booking state, private notes, and
mutation receipts for one member. A separate schedule
document owns all the slots for one expert and Singapore date. Slot claims
advance the slot version. To resolve an expired open slot, the service
closes it with a Mongo clock check before releasing the hold.
The in-process worker retries unfinished claims, overdue decisions, and
pending releases when the process restarts. A claim sets `check_holds`
on its schedule in the same write. Each pass checks up to 128 flagged
schedules and advances through another page of 128 schedules in ID order,
including older holds without a flag. The scan wraps around and starts
again on restart. Recovery compares the holds with booking IDs in Socials
wallets. If a claim committed after the wallet was erased, recovery
releases the slot only if it still has that same hold.

The expert sees the member's display name, question, and booked time.
The member controls their private prep and notes. The member's Career goal
is used privately to match the directory. A failure to load the goal leaves
the directory available after session verification. An accepted chat can
appear in Roadmap independently of a study plan. Both participants retain
reporting after a member loses booking access.

## Account deletion

Private `DELETE /internal/v1/socials/account` erases the owner's member
profile and photo, listing, application, bookings, connections, messages, saved external events and
reports. Upcoming chats of other members with a departed expert are
cancelled and the expert's name and link removed.

Before cleanup, Socials records an erasure marker in `account_erasures`.
It stores only a namespaced SHA-256 digest of the account ID as `_id` and a
UTC `expires_at` date. Each deletion attempt sets a one-hour window, longer
than the gateway's 45-second Socials timeout and the five-second MongoDB
operation timeout. Queries ignore expired markers. MongoDB's TTL index
removes them asynchronously.

Socials sets a one-hour `publish_by` deadline before authentication so
delayed requests cannot outlive an erasure marker. A new member profile,
including one created by a first read, and a first expert application
draft check the owner after insertion and before any further edits.
New bookmarks, reports and first invitations stay hidden until the
request or the recovery worker checks for erasure after insertion.
Invitations and expert bookmarks check both participants. An expert bookmark temporarily
stores `expert_account_id` for that check. Reports check the reporter.
Successful checks remove the temporary fields. Recovery discards
unverified records after the deadline.

A member's first booking also checks for erasure before claiming the slot.
If a check fails, publication waits for recovery. Before another wallet edit,
including expert removal, the service discards an expired first submission
and any matching receipt and hold. A wallet containing only that initial
write is removed. Later independent bookings remain intact.
An erased member's wallet and holds are removed.
Booking retries stop if the member's wallet was deleted during the
request. Deletion deactivates the expert listing before checking bookings. A
submission that lands after the wallet scan checks for the departed
expert again during finalisation or recovery. Connections close before
the service removes messages from all current and past channels, including
legacy channels identified by connection ID. New messages stay hidden
until the sender or recovery worker confirms the channel is still open.
If it has closed, the pending message is removed.

## Community events

Socials mounts `/api/v1/socials/events/community` and runs event recovery only with
`APP_ENV=development` and `ELO_EVENT_HOSTING=true`. The [community OpenAPI document](../../contracts/api/socials-community.yaml)
extends the default contract only in that configuration. Every read and write requires a verified,
onboarded Profile session and checks networking holds on Free and Premium accounts. A hold
also hides the organiser's events until access is restored.

These are free, one-off group events lasting up to seven days. The development pilot allows
each organiser to create up to 50 events per Singapore calendar day, including drafts.
A unique daily slot on the event document enforces this across simultaneous requests.
Retries with the original mutation ID reuse the same event. A draft only needs a title.
An organiser can discard an unchanged draft with a version-checked DELETE. Its content
is erased immediately. A 24-hour marker keeps the organiser, creation identifiers, daily
slot and version to reject late writes, enforce the daily limit and recognise retries.
Publishing also needs a
description, category, future start, later end, a future registration deadline no later than the
start, 1 to 1,000 seats excluding the organiser and either a venue or an HTTPS meeting link.
Industries and skills are optional labels, up to 10 each. Discovery includes these labels and
the category for keyword search and filtering. With both switches enabled, `?personalise=true`
also matches the title, description, industries and skill labels against the caller’s goal and
Skills Profile. The [matching rules](EXTERNAL_EVENTS.md) are shared with public listings.
Organiser labels never change anyone’s Skills Profile.
Times are offset-aware ISO 8601, stored in UTC and entered in Singapore time.
Public fields reject URLs. The service never fetches a meeting link.

Only the organiser sees a draft. Discovery includes published events before registration closes,
including full events with zero remaining seats. Shared links use the public event ID. A
signed-out visitor returns to the event after sign-in and any required setup. Opening the
link does not take a seat. Only the organiser and confirmed attendees get a meeting link in event details. The
organiser can see names and registration times through a separate attendee route. Lists, the
Calendar projection, and notifications never include meeting URLs or attendee identities.

Discovery, Hosting, Going and Calendar read at most 100 events per page in ID order.
Pass a non-null `next_after` as the next request's `after` parameter until the cursor is
null. A page may be empty when organisers are hidden. Explore orders results by date.
For you compares the scores across all pages and both sources before ordering ties by date.

The organiser may edit before the event starts, close registration permanently or cancel before
the end. Capacity cannot fall below the confirmed count. A confirmed attendee can withdraw
before the start, even when registration is closed. Cancellation removes the link and the
Calendar entry. Cancelled events remain visible to the organiser and registered members in
their histories. The deadline closes registration and the end time makes the event completed
on read. The Calendar projection contains only the caller's published and closed events,
including completed history. No Roadmap sessions are created or exported.

Each event owns one `community_events` document. Send a fresh UUID `mutation_id` and the
current `expected_version` (zero at creation). Retry an uncertain response with the same
body and UUID. A unique organiser and creation-ID index prevents duplicate events. Each
subsequent change checks the event version and deadline using MongoDB server time in the
same conditional write as the new attendee list, version and receipt. Two registrations for the
last seat cannot both commit. The latest 256 receipts identify replays and return current
caller-scoped state. An edit or signup can proceed across other members’ registrations and
withdrawals only if every intervening version is accounted for. This rechecks current capacity
and timing and preserves all registrations. Conflicting edits, the same member's other changes,
erasure gaps and older versions fail with 409. Reloading an edit retains changes to untouched
fields and lets the organiser explicitly restore conflicting values before saving again.
If the reply to a new draft is lost, the editor keeps its creation ID. If an edited retry
conflicts with a saved draft, the organiser can copy the unsaved details and open Hosting
to continue from the stored version.

A temporary connection failure or server error during a refresh leaves the last event
details and Calendar dates visible with a warning. The detail page withholds the private
meeting link and roster until refresh succeeds. An access denial or missing event clears
the cached view.

New events and seats carry a temporary `publish_by` until the request or recovery worker
checks erasure. An unconfirmed seat reserves capacity without disclosing meeting details.
Account deletion removes hosted events, embedded registrations and the owner's receipts,
including when hosting has since been turned off. A later recovery cannot revive erased data.
After a confirmed write, Socials sends best-effort in-app notices to the organiser and member
on registration or withdrawal, and to confirmed attendees on cancellation or changes to
the title, description, times, format, venue or meeting link. While hosting is enabled, account
deletion also sends a cancellation notice for each active event. A networking hold and its
release send temporary availability notices. These notices give the event time and link to
Going without identifying the organiser or the reason. Each process sends at most eight
event notices at once. Delivery stops after 30 seconds per change, including waiting for capacity.
The existing private Notification token is sufficient. A failed notice does not undo a change.

## Verification

Run `python -m pytest` in the service with its test dependencies. Set
`MONGODB_TEST_URI` explicitly to a disposable standalone Mongo instance to
exercise concurrency, recovery, and the API. Each test creates and removes
its own database.
