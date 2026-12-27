# Profile service

Stores each user's background, education and planning preferences so future
assessments and roadmaps can use their saved information. P01–P16 are available.

## Private admin portal

The [local admin profile](../../infrastructure/docker/README.md#local-admin-testing) supports workspace testing. The optional [admin deployment](../../docs/production.md#private-admin-portal) runs `admin_portal.main` separately from Profile with its own database and sessions.

- `POST /api/v1/profile/activity` accepts consented workspace usage.
- `POST /api/v1/admin/access` checks the browser session for workspace entry. The gateway strips `/admin` from portal pages and API requests. Only the configured owner can use `POST /api/invite` and `POST /api/revoke` to manage membership.
- Portal `GET /api/overview` reports verified accounts, plan mix, usage and purchase interest for the selected period, with [Umami reporting status](../../docs/setup.md#admin-reporting), traffic, browser timing and error summaries.
- Portal `POST /api/users` and `POST /api/records` require record permission for the verified account directory, search, creation date and progress filters, daily activity lists and profile sections. Authorized views open without a reason prompt and remain audited. Records open with **All** types selected and support keyword, type and date filters. Profile history excludes unfinished setup answers. Owners manage it with `POST /api/record-permission` and grant permissions with `POST /api/role`. Only managers and owners can use `GET /api/requests` and `POST /api/grant` for submitted waitlist matches.
- `POST /api/enroll` returns setup details only for pending members. `POST /api/password-reset` and `POST /api/authenticator-reset` email purpose-specific codes. `POST /api/authenticator-setup` verifies the admin password and email code before issuing a replacement key. `POST /api/login` verifies the authenticator for setup, sign-in and password reset.
- Private Profile operations under `/internal/v1/profile/admin/` include `GET overview`, `GET requests` and `POST identity`, `users`, `records`, `grant`, `premium` and `premium-change`. The owner can list verified accounts by email or creation date, grant complimentary access through a date or until revoked, change or revoke grants and manage exact email addresses (including before signup) and domains through the matching portal endpoints `POST /api/premium` and `POST /api/premium-change`. See [the specification](SPECIFICATION.md#payments-switch-and-purchase-interest) and [Admin contract](../../contracts/api/admin.yaml).

## Premium billing

The session reports `account_type` as `premium` for an active Stripe Premium
subscription, a [complimentary trial](../../docs/production.md#complimentary-premium-trials), an [email invite](../../docs/production.md#invited-premium-uat-testers) or a manual grant. Career, CV and Roadmap use that value
for plan limits. Configure Stripe to enable the upgrade and billing portal in
**My profile → Plan and billing**. See the [Stripe setup guide](../../docs/setup.md#stripe-premium-billing).

| Endpoint | What it does |
|---|---|
| `GET /api/v1/profile/billing` | Read the caller's plan and reconcile their Stripe subscription when billing is enabled. |
| `POST /api/v1/profile/billing/checkout` | Open or resume Stripe Checkout for the configured recurring Premium Price. |
| `POST /api/v1/profile/billing/weeks` | Open Stripe Checkout for 1–24 extra roadmap weeks at the configured one-time Price. Free accounts only. |
| `POST /api/v1/profile/billing/portal` | Open the caller's Stripe customer portal for payment methods, invoices and cancellation. |
| `POST /api/v1/profile/billing/cancel` | Cancel the caller's active subscription at the end of the paid period. |
| `POST /api/v1/profile/billing/resume` | Keep a subscription that is scheduled to cancel. |
| `POST /api/v1/profile/billing/webhook` | Verify the `Stripe-Signature` header and reconcile the linked account. |
| `POST /api/v1/profile/billing/interest` | Record a direct Premium request, week-token purchase interest or a waitlist click in the `purchase_interest` collection. |
| `POST /api/v1/profile/premium-welcome/seen` | Dismiss the one-time welcome shown to invited accounts (`premium_welcome` in the session). |

`STRIPE_PAYMENTS_ENABLED=false` (the production default) turns Stripe off: checkout,
portal, cancellation and webhooks answer 503, `auth-config` reports
`payments_enabled: false`, and the frontend offers the Premium waitlist form
instead. Do not turn it off while live subscriptions exist, because they can no
longer be cancelled or reconciled.

Checkout and portal requests use the caller's verified session and take no body.
The week purchase takes `{"quantity": 1..24}`. The session and billing view report
the caller's unspent week tokens as `week_tokens` and the exclusive end date of
their extended access as `premium_acc_access` (Singapore date, or null). Free
accounts receive one week token each Singapore month after the month they joined.

| Internal endpoint (not routed by the gateway) | What it does |
|---|---|
| `POST /internal/v1/profile/week-tokens/spend` | Roadmap spends one week token for the caller's session, setting `premium_acc_access` to seven days after the latest of its current value, today and the optional `starts_on` (at most 31 days ahead, else 422). Idempotent by `key`; 409 when no tokens remain. |

See the [billing lifecycle](SPECIFICATION.md#premium-subscriptions).

## Synthetic product feedback

| Endpoint | What it does |
|---|---|
| `POST /api/v1/profile/product-feedback` | Accept a signed-in local tester's Settings report and return an opaque receipt. Disabled by default. |

The [isolated feedback demo](FEEDBACK.md) starts a separate, loopback-only
review console. Reviews and approved actions stay local. The deletion receipt
below has its own collection and purpose.

## Account deletion

| Endpoint | What it does |
|---|---|
| `DELETE /api/v1/profile/account` | Permanently delete the signed-in account and its data in every service. Body `{"confirmation":"DELETE"}`. |
| `POST /api/v1/profile/account-feedback` | Attach optional feedback to a deleted account, once, with the token from deletion (valid 24 hours). No session. |

Deletion signs out other sessions, deletes the Stripe customer, asks each data-owning
service to erase the owner, then erases Profile last. A subscription that cannot
be cancelled blocks deletion. A peer failure returns 503 and leaves the owner
session usable for a retry. After all peers confirm erasure, a durable marker on
the account disables normal access. Profile removes its other records before
removing the account. Startup and a repeated DELETE with the original bearer
can both finish interrupted local cleanup, even after session removal.

The `deletion_feedback` collection keeps the old account ID, account age in
days, Premium status and any feedback. Separate digests let the same DELETE
retrieve the receipt until feedback is submitted or 24 hours have elapsed.
The bearer and feedback token are never stored in plaintext.

## Manual capabilities — C07

| Endpoint | What it does |
|---|---|
| `GET /api/v1/profile/capabilities` | Read account-level capability declarations, their revision and text/count limits. |
| `POST /api/v1/profile/capabilities` | Add a declaration without a CV, keep a same-name claim distinct, or explicitly attach another description. |
| `POST /api/v1/profile/capabilities/attachment` | Explicitly refresh/change a declaration's CV evidence link or detach it while preserving the statement and link history. |
| `POST /api/v1/profile/capabilities/withdrawal` | Take back one description a person added (used by Undo on Skills Profile). A declaration left with no description is removed; repeating the request is harmless. |

Declarations belong to the existing account and survive CV uploads and selection
changes. Writes use body `expected_version` and `mutation_id`; repeated input with
the same key replays safely. Same-name matches require an explicit attach/distinct
choice. CV attachments validate the exact owner-visible item/version through
`CV_SERVICE_URL` (default `http://cv-service:8000`). Plain additions need no CV
service. After a write that changes the declarations version (including a
confirmed Skills Profile save), Profile tells Assessment in the background through
`ASSESSMENT_SERVICE_URL` (default `http://assessment-service:8000`), forwarding the
owner's bearer; a failed notification never fails the write. Matching uses effective skill evidence from projects, work, education or
standalone skills. Team-only, observed or denied support cannot establish that
source link. Attachments retain an item fingerprint when available; unknown older
fingerprints stay unverified. An unchanged source fingerprint is not invalidated
by an unrelated CV edit. Manual descriptions remain user declarations; unknown ability levels
and experience stay null. Detailed limits and persistence rules are in the
[service specification](SPECIFICATION.md#manual-capabilities--c07).

## Shared profile — P01–P08

| Endpoint | What it does |
|---|---|
| `GET /api/v1/profile` | Load your latest saved details. |
| `PATCH /api/v1/profile` | Save changes to background, employment, education, application date or weekly hours. Use `?onboarding_draft=true` to resume and update the same initial setup draft. |
| `GET /api/v1/profile/versions/{version}` | Read a saved profile by its API revision. Draft answers are available only through the current profile. |

## Education choices — P01–P03, P07/P08

| Endpoint | What it does |
|---|---|
| `GET /api/v1/profile/school-categories` | List the five school categories. |
| `GET /api/v1/profile/school-countries` | List countries for university searches. |
| `GET /api/v1/profile/institutions` | Search school suggestions by category, name and country. |

Users can also enter an unlisted institution. Students provide current education;
other occupational statuses use their last education.

## Employment suggestions — background / initial setup

| Endpoint | What it does |
|---|---|
| `GET /api/v1/profile/companies?q=...&limit=20` | Search 7,120 international/Singapore employers (including a 713-entry Singapore supplement), alphabetical by name for an empty query; typed searches prioritise reported employee count. |
| `GET /api/v1/profile/industries?q=...&limit=20` | Search common industry suggestions. |

Both fields also accept manual names. Reference lists stay in JSON, outside MongoDB;
only the user's selected or typed answers are saved. No external API key is needed.

## Planning preferences — P04–P06

The shared profile endpoints above save the application date (P04) and normal
weekly hours (P05). P06 adds temporary periods of lower availability:

| Endpoint | What it does |
|---|---|
| `POST /api/v1/profile/availability-periods` | Add a reduced-availability period. |
| `PATCH /api/v1/profile/availability-periods/{period_id}` | Change a period. |
| `DELETE /api/v1/profile/availability-periods/{period_id}` | Remove a period. |
| `GET /api/v1/profile/planning-inputs` | Read planning preferences and any issues that need attention. |

Periods use inclusive Singapore dates and cannot overlap. Planning preferences
supply inputs; they do not generate a roadmap.

## Account access — P09–P12

| Endpoint | What it does |
|---|---|
| `GET /api/v1/profile/auth-config` | Read safe email/Google/LinkedIn capabilities, the server-selected mode, synthetic feedback availability and the current terms and privacy versions. |
| `GET /api/v1/profile/auth/local-accounts` | Choose an existing development account (disabled in Google mode). |
| `POST /api/v1/profile/auth/attempts` | Start a registration or sign-in attempt. |
| `POST /api/v1/profile/auth/complete` | Register with email/password (or configured Google or LinkedIn), or sign in; new accounts require email verification. Email registration needs `legal` with the current terms and privacy versions and the marketing-email choice (422 otherwise); Google and LinkedIn registration may omit it and accept after sign-in. |
| `POST /api/v1/profile/auth/attempts/cancel` | Cancel an access attempt. |
| `POST /api/v1/profile/auth/linkedin/start` | Return the LinkedIn authorisation URL and a single-use state bound to the attempt (404 when LinkedIn is not configured). `complete` then takes `linkedin: {code, state}`. |
| `POST /api/v1/profile/auth/onboarding-name` | Save the display name a new Google or LinkedIn account confirms once during onboarding. |
| `PATCH /api/v1/profile/auth/name` | Change the signed-in account's display name (1–80 characters). Socials cards pick it up on the member's next profile read or save. |
| `GET /api/v1/profile/auth/session` | Validate the current elo session. |
| `POST /api/v1/profile/auth/logout` | Revoke that session without deleting saved data. |
| `GET /api/v1/profile/auth/sessions` | List the account's signed-in devices, current first, with a coarse browser-and-platform label and sign-in time. The raw User-Agent is never stored. |
| `DELETE /api/v1/profile/auth/sessions/{id}` | Sign out one other device (409 for the current one; use logout). |
| `POST /api/v1/profile/auth/sessions/sign-out-others` | Sign out every device except this one. |
| `POST /api/v1/profile/auth/forgot-password` | Email a password reset code for an existing verified email/password account. |
| `POST /api/v1/profile/auth/reset-password` | Set a new password using the code; invalidate old sessions and credential attempts. |

Browser access uses server-derived HttpOnly session cookies through the gateway,
with matching public tab markers and custom headers for CSRF protection. Production
cookies require HTTPS. Non-browser and internal clients retain explicit bearers. Email accounts sign in with email
and password (registration and password reset need 8–128 characters, a capital letter and a special character; sign-in accepts existing passwords). The current local configuration disables Google sign-in. New registrations
accept any valid email address and require an emailed OTP before an account is created.
Pending details live in the expiring verification attempt; resume that attempt or
start registration again. When a password account receives repeated failed
sign-ins, its owner may need an emailed code with the correct password.
The authenticated account response exposes the server-owned CV review policy:
all accounts use item scope. Its existing version 1 wire contract keeps older CV
deployments compatible while the CV service upgrades saved policy snapshots.
Existing account records need no update.
Duplicate registration returns 409 with an explicit email-already-registered message.
Signing in with an unregistered email returns 404 and offers **Create new account**
on the sign-in screen. An existing account with an incorrect password returns 401.
The sign-in screen links to Forgot password. Reset codes expire after ten minutes
and allow five guesses. Recovery requires the account email address; Google-only
accounts use Google's recovery. Successful resets preserve all saved profile data.
Development can use synthetic accounts with a chooser that only prefills email,
or email/password sign-in with real Gmail delivery; see the [setup guide](../../docs/setup.md#local-emailpassword-sign-in-and-real-gmail-delivery).

## Initial setup — P13/P14

| Endpoint | What it does |
|---|---|
| `POST /api/v1/profile/onboarding/complete` | Validate and atomically save initial background plus its completion marker. |

`GET /api/v1/profile` includes canonical `onboarding_complete` and `onboarding_state`.
Partial PATCH saves do not complete setup. Students provide category, institution
and current year; other statuses can explicitly choose no previous education.
Employed users also provide employer, role and industry. Unemployed users answer whether they have worked before; a yes adds the same questions about their last job. A no asks graduation year after the last school, unless no previous education applies. Graduation year is saved with education and can be edited later. Course and planning inputs are optional. Ordinary edits preserve initial completion.

## Email verification — P16

| Endpoint | What it does |
|---|---|
| `POST /api/v1/profile/auth/verify-email` | Create the verified account, or finish eligible legacy verification, using its six-digit emailed OTP. |
| `POST /api/v1/profile/auth/resend-verification` | Send a replacement code subject to cooldown/rate limits. |

Pending accounts have no private session. Codes expire in 10 minutes, allow five
incorrect guesses and are replaced on resend (preserving the active code if a resend fails).
In the test stack (`compose.test.yaml` with the `mailpit` profile), captured mail appears at `http://127.0.0.1:8026`.

## Expert email

Socials forwards the applicant's bearer to these private endpoints. Successful
verification proves mailbox access for one application. Sign-in details stay unchanged.

| Internal endpoint (not routed by the gateway) | What it does |
|---|---|
| `POST /internal/v1/profile/expert-email/code` | Send an email code or recover the current delivery receipt during cooldown. |
| `POST /internal/v1/profile/expert-email/verify` | Verify the code for the same account, email and application context. |

See [verification and retry rules](SPECIFICATION.md#expert-work-email).

## Legal acceptance

| Endpoint | What it does |
|---|---|
| `POST /api/v1/profile/legal/acceptance` | Record that the signed-in user accepts the current Terms of Service and Privacy Policy (409 if either version is out of date). |

Accounts report `legal_acceptance_required: true` until both current versions are
stored, including accounts created before acceptance was recorded. The current
versions are set in `app/domain/legal.py`. Change them together with `LEGAL_VERSIONS`
and the text in `apps/frontend/src/features/legal/documents.ts`; a frontend test
compares the two.

## Privacy settings

| Endpoint | What it does |
|---|---|
| `GET /api/v1/profile/privacy` | Read the usage analytics and marketing email choices. Until the user chooses, analytics is on, except for students in secondary school; marketing emails are off. |
| `PUT /api/v1/profile/privacy` | Save the analytics choice, the marketing email choice, or both. |

Analytics collection and marketing emails are not implemented yet; this stores the choices they will follow.

## Environment

`auth-config` exposes `development_tools_enabled` only when `APP_ENV=development`,
regardless of sign-in mode. This enables the onboarding preview, which writes no profile
data, and the Development strip that calls the development-only plan switch and reset
routes. No extra environment variable is needed.

`local_test` is development-only. `email` enables email/password production access;
`google` adds Google access. Production requires encrypted authenticated SMTP and a
server-only OTP hash key. See [service rules](SPECIFICATION.md).

## Using the service

Only the signed-in owner can read or change private details. Writes include the
latest `expected_version`; planning and Finish setup writes also need an `Idempotency-Key` so retries
are safe. Deletion takes `expected_version` as a query parameter. Planning-input
reads require the device `time_zone`; optional `start_date` and `end_date` give a capacity window.

- [Run the application](../../docs/setup.md) · [Run tests](../../docs/testing.md)
- [Detailed service rules](SPECIFICATION.md) · [School data](app/data/README.md)
- [Request/response schemas](../../contracts/api/profile.yaml)

For Python code reload in Docker, use the [development Compose override](../../infrastructure/docker/README.md#hot-reload-during-development). Dependency changes need a rebuild; JSON snapshot changes need an API restart.

Capability and skills-profile responses expose `skill_groups`, mapping each skill name to its display category; it is derived on read and never stored. Capability responses additionally expose shared `canonical_skill_id` and `skill_registry_version`. Existing declaration IDs, name-based keys, source attachments and mutation semantics are unchanged. Roadmap reads saved planning defaults but owns the user's per-plan preparation target and chosen weekday budgets.

## Guided Skills Profile

| Endpoint | What it does |
|---|---|
| `GET /api/v1/profile/skills-profile` | Read saved/draft manual experience, education, interests and source-linked skill dimensions. |
| `PUT /api/v1/profile/skills-profile` | Save a versioned draft or explicitly publish reviewed manual skills through existing declarations. |

The CV-owned chat guides intake through these APIs. Partial profiles preserve
unknowns; saving does not verify mastery or establish job fit. See the
[specification](SPECIFICATION.md#guided-skills-profile).
