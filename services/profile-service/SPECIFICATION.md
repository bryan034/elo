# Profile service rules

P01–P16 and C07 account declaration endpoints are implemented. Jira acceptance criteria remain the product source of
truth. The [README](README.md) lists available endpoints, and the
[OpenAPI contract](../../contracts/api/profile.yaml) defines request/response fields.

## Complimentary Premium

The Profile container's [operator command](../../docs/production.md#complimentary-premium-trials) looks up verified accounts by email and grants access by UUID. It stores an inclusive Singapore date in `accounts.premium_trial_through`. A grant requires a verified Free account without a Stripe customer or current trial. A conditional update prevents conflicting grants or linking a Stripe customer during a trial. Early revocation requires the matching last day.

Profile computes access on each session and billing read. An active trial blocks both types of checkout and the monthly Free week grant. Expiry requires no scheduled job and leaves manual entitlements, billing state, saved work and bought weeks intact.

## Owner-managed Premium

The portal owner can search verified, non-deleting accounts by display name or email, in pages of 20 per plan. The owner can grant or change complimentary access without a form. A required `through` value accepts an inclusive Singapore date within 365 days or explicit null for no expiry. Open-ended grants use the existing 9999-12-31 storage value. Invitation grants also carry a welcome marker. Revocation ends manual, open-ended and dated grants and excludes the account from the current invitation, email and domain rules. Active Stripe subscriptions are read-only. Account changes require the revision shown during confirmation and a conditional update against the current grant and billing fields. The portal audits searches without their terms and records changes with hashed actor and target identifiers.

Profile stores exact normalized email addresses and domains and unique rule revisions in `premium_domains`. Session and billing reads resolve a matching rule dynamically, including for newly verified accounts. Removing a rule requires its revision and preserves independent entitlements. The owner uses `add_email` with an email and `remove_email` with the email and revision. The directory returns these rules in `emails` even before registration. Email rules have no expiry and send no messages. Matching uses the same normalization as signup and preserves plus tags. Account deletion erases the exact address rule. Re-adding a removed address or domain creates a fresh rule.

## Invited Premium

The operator command stores normalized emails in `premium_invites`, each with a welcome version: `uat` (`--uat`) or `thanks`. The next session check of a verified account with that email sets `premium_trial_through` to `9999-12-31` and `premium_welcome` to `pending`, once per account, unless its Stripe subscription is active, incomplete or awaiting payment. The session reports that version as `premium_welcome` until the owner dismisses it. `uninvite` deletes the invite and ends the access it granted.

## Premium subscriptions

Stripe owns recurring billing. Profile owns the subscription state that Elo uses
for access. A verified account starts one subscription through Stripe Checkout
for the server-configured Price. Profile binds the Stripe Customer ID to the
account UUID before creating a Checkout Session. Checkout tags the subscription
with that UUID and the chosen Price ID. Existing subscriptions retain that Price
when you change the configured Price for new checkouts.

The optional `accounts.billing` object stores the Customer ID, Stripe mode,
subscription state, sync revisions and the latest checkout attempt. Concurrent
requests reuse the open Stripe session or its idempotency key. Profile saves the
Stripe session ID before returning its link. After five minutes Profile can
replace a reservation whose link was never returned, and the old request can no
longer publish its link. Existing account records need no migration.

Both checkout paths record the Stripe mode and start time in
`accounts.billing_customer_pending` before requesting a customer. Linking
clears the marker. After an interrupted request, Profile looks up the
customer by exact email and checks its account UUID metadata before
retrying creation. This also covers retries after Stripe's idempotency
key expires. Ambiguous matches and mode mismatches stop the operation.

Deletion atomically claims `accounts.billing_closing` and reads the latest
billing state. Checkout cannot link a new customer or save a session
while this claim is active. The claim expires after five minutes so an
interrupted deletion can be retried. Only its current holder can start
final cleanup. Profile closes the customer in the matching Stripe mode
before purging other services, including when Checkout is unreconciled.
An unresolved customer creation blocks deletion for five minutes if no
match is found. Stripe lookup or closure failures return 503 and preserve
the billing information for a retry before deletion. Status, portal and
subscription changes also check the authenticated account UUID when
reloading the owner. A confirmed deleted Stripe object resolves a pending
customer even when the email lookup is empty. An unexplained missing ID
still blocks deletion. Purchase-interest writes expire after five minutes
and stay out of reports until Profile verifies the account again. A failed
owner check removes the write or leaves it subject to expiry. A new daily
activity record also starts with a five-minute expiry. Profile extends it
to the regular retention period only after checking the account again.

An unfinished creation transfers to `billing_cleanup` before the account
is removed. A late reply supplies the exact customer ID to the pending
account or the cleanup record. The record contains the original UUID,
Stripe mode, an account-specific email digest, optional customer ID and
retry state. It contains no email address, authentication token or payment
information. Recovery runs with matching billing credentials on startup
and every minute, claiming at most ten due records per pass. A claim can
be retried after five minutes, including after a process interruption.

Recovery waits for account erasure. If creation was never acknowledged,
Profile searches by account UUID metadata. Only an empty successful search
after a full day can retire an unresolved record. A known ID is verified
against the current Stripe customer, original mode, account metadata and
email digest. A customer linked to any current account is protected.
Confirmed deletion removes the record. Failed or ambiguous verification
does not authorize deletion. The worker logs error classes without identifiers.

Signed webhook events and authenticated visits to Plan and billing fetch the
current Stripe subscriptions for that customer. Profile checks customer,
account metadata and Price before granting access. Each read claims a revision
first, and only a newer read than the one saved can overwrite it, so a slower
read never replaces a newer update. A repeat or delayed webhook reads
current Stripe state again. Stripe can retry after a temporary failure. The
Checkout return URL shows progress and sends the user back to Plan and billing.

The billing view reports an active subscription's price, interval, period end and
whether it is scheduled to cancel, read from Stripe. `POST /billing/cancel` and
`/billing/resume` change that schedule and return the updated view; both answer
409 without an active subscription.

An `active` subscription grants Premium. When a customer schedules cancellation
at the end of a period, Premium continues while Stripe reports `active`. When
Stripe reports an incomplete, past-due, unpaid, paused or ended subscription,
the Stripe grant is inactive. A pending or unpaid subscription blocks new
checkouts until the user resolves or ends it. Each account keeps its existing
manual `account_type` grant independently. Ordinary session reads use MongoDB,
so other Elo services do not call Stripe.

In development, the dev tools can force the signed-in account's effective plan
to Free or Premium. The override takes precedence during session reads and
billing reconciliation. Stripe subscription status continues to reflect Stripe,
and cancellation is handled through the billing portal. The override applies
only while the Profile service runs in development. Opening or resuming Premium
Checkout with no subscription or manual Premium grant clears a Free override
so the new subscription can grant access. Switching to Free after activation
keeps the subscription intact and blocks a duplicate purchase.

### Extra roadmap weeks

Free accounts can buy 1–24 extra roadmap weeks at once with the optional
one-time `STRIPE_WEEK_PRICE_ID` Price. Stripe owns the amount; the billing view
reads the Price once and caches it in the process for ten minutes, and reports
`week_price` only for an active one-time Price. A Stripe failure hides the price
without failing the view. Premium accounts get 409, and billing or a missing
Price gives 503.

`POST /billing/weeks` reuses the account's Stripe Customer and creates a
`payment` Checkout Session with the week Price, the requested quantity and the
account UUID in session and payment metadata. Profile stores the session ID,
price ID, and quantity in `accounts.billing.week_checkouts` before returning the
link. When 20 checkouts are pending, new checkouts wait until a slot clears.

Signed `checkout.session.completed` and
`checkout.session.async_payment_succeeded` events for payment sessions, and every
authenticated read of the billing view, settle pending week checkouts. Profile
retrieves the session from Stripe and credits only a paid payment session for the
account's customer and UUID with the original price and quantity. One atomic
update removes the pending ID and adds the quantity to
`accounts.week_tokens.balance`, so replays and concurrent reads credit once.
Expired sessions, and completed sessions that are unpaid with no processing
payment, are removed without credit. Stripe errors leave the ID pending.

### Monthly week token and extended access

A Free account (effective account type) receives one week token per Singapore
calendar month, starting the month after `created_at`. The grant happens on the
first session or billing read in that month. One atomic update adds to
`week_tokens.balance` and records `week_tokens.monthly_grant` (`YYYY-MM`), so
concurrent reads grant once. Missed months are not back-filled, and granted
tokens accumulate with bought ones.

`accounts.premium_acc_access` is a Singapore calendar date (`YYYY-MM-DD`). A Free
account has Premium-level access to every date strictly before it; without it,
there is no access beyond the starter weeks.

Roadmap spends one token through the internal
`POST /internal/v1/profile/week-tokens/spend` with the owner's bearer and a
`key` (1–120 of letters, digits, `:`, `_`, `-`) and an optional `starts_on`, the
first date of the window the token pays for (at most 31 days after today in
Singapore, else 422). One atomic update decrements a positive balance, records
the key and sets `premium_acc_access` to seven days after the latest of its
current value, today in Singapore and `starts_on`, so a window planned before it
starts keeps all seven days. It compares the
previous date, so concurrent spends keep every extension. A key already in
`week_tokens.receipts` (latest 200) returns the current balance and date without
spending (today, if the account has no date). With no balance the route returns
409 "There are no more weeks to add to this roadmap."

## Payments switch and purchase interest

`STRIPE_PAYMENTS_ENABLED` (`true` or `false`; blank means `true`, and the
production Compose file defaults it to `false`) controls whether Profile
configures Stripe at all. When off, the billing view reports `enabled: false`,
Stripe routes answer 503, and `auth-config` returns `payments_enabled: false`.
`POST /billing/interest` takes `{"kind": "week_tokens" | "premium_waitlist" | "premium_request",
"quantity": 1..24 | null}` from a signed-in account and inserts one
`purchase_interest` document per click. It grants nothing.

The admin queue reads all pages of submitted Google Forms responses. It matches the latest answer to the single required Email or Email? text field to one verified, non-deleting account. A click or direct interest event never qualifies. The request ID binds the submission, timestamp, address and account. Both request and email grant inputs are checked against fresh responses. The conditional update checks verification, email, billing, account type, trial state, request ID and last used submission time. Waitlist grants use the same date or no-expiry choice as direct grants.

Workspace Admin uses the browser's matched cookie and tab marker to obtain a signed, eight-hour entry cookie scoped to `/admin`. Profile rechecks the session digest on every request. The portal also checks membership, configured ownership and the signed-in address before serving even static assets. Pending members have 30 minutes to open Admin with the matching verified elo account. First entry shows a locally generated TOTP QR code and manual key. A valid authenticator code completes setup atomically and removes access to the key. New and reset passwords use the elo signup rules. Existing passwords remain valid. A separate password and one-use authenticator code open a one-hour admin session tied to that elo session.

**Forgot password?** sends a six-digit code to the verified member address. The code expires after ten minutes and is bound to the requesting elo session. A successful reset requires a fresh authenticator code, replaces the active admin session and preserves the linked authenticator. Successful sign-in clears pending reset codes.

**Lost or changing authenticator?** sends a separate ten-minute code to the same verified address. The admin password and this single-use code authorize a new QR code and manual key for ten minutes in the requesting elo session. Verifying the new app replaces the old secret and active admin session together. Abandoned setup leaves the original authenticator linked. A new recovery request or successful login cancels unfinished replacement.

The owner alone can invite, revoke and delegate record and grant permissions independently. Without a configured owner, all entry is denied. The workspace rechecks access on focus and every minute while the Admin link is visible.

User records are read-only. The directory lists all verified, non-deleting accounts in pages of 20, sorted by creation time (newest by default). Search and inclusive Singapore creation dates combine with filters for a previous Skills Profile save, a current goal and a retained CV. Profile asks Career and CV for matching account IDs in batches of up to 500 before pagination. Failed reads block filtered results. Each section returns up to 10 records scoped to one account. Opening a profile loads all eight sections and supports filtering loaded records by keyword, type and Singapore date. Undated records appear under Any time. The portal audits lookups and section views for 90 days. The default audit context is profile. Older clients can still supply support or safety. Profile uses a separate records token for fixed, service-defined projections. Authentication secrets, private conversations, source files and billing identifiers are excluded. An unavailable section must not be interpreted as an empty database.

Record readers can list verified accounts active on a selected Singapore day within the last 30 days, in the last 7 or 30 days, or on at least 3 or all 7 of the last 7 days including today. Counts use recorded activity only.

Activity accepts a closed list of workspace sections, visible seconds and a
week-offer click flag. Profile checks the current legal version and privacy choice.
Daily totals expire after 37 days and are erased on account deletion. Activity
and Premium clicks count unique accounts within the selected Singapore period.
Regular users are active on three or more distinct days within seven days.
The daily chart includes the intersection of those regular accounts with
that day's active accounts. The current regular count also includes regular users who did not visit today.

Overview covers 7, 14 or 30 Singapore calendar days including today so far, all available history, or inclusive custom dates through today. All time omits the comparison and requests all retained Umami data. The daily series is limited to the retained 37 days and is empty for expired periods. Account and plan totals reflect current verified accounts excluding deletions. Signup counts use creation time for those accounts and compare with the same window shifted back by the selected number of days. Repeat visitors are active on at least two distinct days within the selection. Section reach divides unique section visitors by active accounts. Visible time includes idle tabs in the foreground. Waitlist interest counts distinct accounts clicking the Premium waitlist link, independent of submitted requests.

The portal reads Umami traffic, performance and browser error summaries for the same interval. The portal uses the configured read-only API key when present, otherwise it signs in with the reporting account. It returns aggregate counts, 75th-percentile timings and an allowlisted `umami_status` for connection troubleshooting. Credentials and upstream error bodies stay private. Unavailable timing or error reports leave other metrics intact. A zero timing from Umami means there is no usable sample for that measure.

The owner directory accepts `all`, `free` and `premium` plans and case-insensitive partial name or email matches. It returns up to 20 verified accounts per page, ordered by email and account ID. Each row supplies its own access source and revision. The owner confirms a complimentary grant, revocation or exact email or domain change separately. A stale revision requires a fresh search. Subscription management remains in Stripe.

## Manual capabilities — C07

- The logical `users` authority is the existing `accounts` record. Its server-owned
  UUID `id` is canonical `user_id`; `owner` remains the existing authentication
  namespace. No account migration or duplicate profile/skill authority is needed.
- `capability_declarations` and `declarations_version` are embedded in that account.
  They are independent of P-series profile versions, onboarding and CV selection.
  Writes only `$set` these fields and their recovery marker, preserving credentials,
  identity, verification, sessions and existing profile/planning information.
- Entry requires a name (1–120 characters after trimming), description (1–2,000),
  nonnegative integer `expected_version`, `mutation_id` (1–128 ASCII letters,
  digits, hyphens or underscores) and mode `new`, `distinct` or `attach`. Names
  reject control characters; descriptions permit line breaks and tabs. At most
  100 declarations and ten descriptions per declaration are stored. No CV,
  independent proof, onboarding completion or particular target is required.
- `new` detects trimmed, case-insensitive account declaration names and returns
  409 `matching_capability` with the existing matches. `distinct` explicitly
  retains a separate declaration identity. `attach` requires exactly one
  `attach_to_id` or `cv_match` and preserves the original description while adding
  a separately identified contribution. Reattaching identical text is a no-op.
- `cv_match` contains `cv_id`, `item_id` and `cv_version`. The Profile service
  forwards the current bearer to CV's owner-scoped API, verifies the ready CV,
  exact version, nonremoved item and matching canonical skill in its effective
  skill/source records, and records that bounded reference
  only on attachment. A changed or unavailable match returns 409 `match_changed`;
  unavailable service returns 503. No CV query happens for ordinary no-CV entry.
  The frontend presents matching CV evidence for explicit attach/distinct choice.
  Cross-service validation is not a transaction: an attachment refers to the
  verified source version, and later CV changes do not rewrite the declaration.
- Project, work and education evidence may support a matching skill even when the
  source title is different. A team-only, observed or denied source cannot be used
  merely because another item supports the same skill. Legacy CV responses without
  effective skills allow only an explicit standalone canonical skill match.
- `attached_source_fingerprint` stores CV's bounded item fingerprint, or null if
  an older response does not supply one. Missing fingerprints never establish a
  current verified relationship. CV owns current relationship assessment through
  its API; Profile does not query CV during ordinary declaration reads.
- `POST /api/v1/profile/capabilities/withdrawal` accepts `declaration_id`,
  `contribution_id`, `expected_version` and `mutation_id` and takes back one
  description the person added (Undo on Skills Profile). A declaration left with
  no description is removed; an unknown or already-removed description is a
  no-op that does not change the version. It follows the same version check and
  mutation receipts as the other writes.
- `POST /api/v1/profile/capabilities/attachment` accepts `declaration_id`,
  `expected_version`, `mutation_id` and nullable `cv_match`. It validates the
  account's existing declaration name against a proposed source, or explicitly
  detaches without a CV dependency. The manual statement, contributions, identity
  and provenance survive either action. Up to 100 prior/new attachment changes
  with timestamps and fingerprints are retained; the limit rejects additional
  changes without truncating history. An identical source/fingerprint is a no-op
  even when the overall CV version changed. Older null fingerprints remain
  unverified until an explicit successful refresh records a fingerprint.
- Attachment changes reuse the existing receipt and account compare-and-set
  boundary. A committed retry returns current state without revalidating a CV
  that may since have changed. Different content under the same mutation key is
  rejected; stale or foreign declarations cannot trigger a source attachment.
- Each declaration and contribution has a stable UUID and timestamps. Provenance
  remains `user_declared`, including when attached to CV evidence. Proficiency,
  experience months and independence stay null. Shared `skill_id` normalization
  v1 is `skill:` followed by NFKC text, collapsed whitespace and case folding;
  punctuation remains significant. It identifies a skill name, not target fit,
  mastery, synonym equivalence or independent evidence. Different source IDs with
  the same skill identity do not increase confidence by counting repetitions.
- An account compare-and-set enforces the declaration revision and last mutation
  marker. Durable `capability_mutations` reserves the owner, key and fingerprint.
  A pending receipt holds the candidate until acknowledgement so a crash between
  the account write and acknowledgement is recoverable on standalone MongoDB.
  Sealing the receipt removes the candidate declarations or Skills Profile payload
  while keeping the replay metadata. Current reads use the account.
- Retrying the same key/body returns the latest declarations without reverting
  subsequent edits. Different bodies sharing a key return 409. No-ops reserve and
  acknowledge their keys without incrementing the effective declaration version.
  Failed or stale writes preserve saved state and the UI draft.
- CV composes these declarations through the authenticated API with the explicitly
  selected CV snapshot and retains a version vector. CV-specific extraction,
  corrections, removals and clarification answers remain CV-owned. J/G generation,
  analyses, target-fit judgments and downstream notifications are separate work.

## Background and education — P01–P03, P07/P08

- Occupational status is one of Student, National Service, Unemployed or Employed;
  no status is inferred from the CV.
- Students are asked where/what they are studying. Other statuses are asked where/
  what they last studied and do not need a current study year. Non-students may
  have no applicable previous education; a named course is optional.
- Categories are Secondary School, Institute of Technical Education,
  Polytechnic / Diploma, Junior College and University.
- School suggestions come from bundled reference snapshots, not MongoDB or live
  catalogue calls. Missing schools can be entered manually; suggestions do not
  establish enrolment, accreditation or eligibility.
- Catalogue selections use a saved ID; the server supplies the name and source
  date. Custom names and courses are trimmed, limited to 300 characters and reject
  blank/control-character values. Combined programme wording is preserved.
- Current study years are positive whole numbers, including years beyond four;
  labels reflect school category. Calendar time does not advance the year.
- Omitted fields stay unchanged. An optional course or a non-student institution
  can be cleared explicitly; changing status/category retains existing education
  and asks for review before reusing it in the new context.
- Confirmation uses `confirm_education_context`. A mismatched catalogue school or
  study year must be corrected for the new category. Institution changes retaining
  a course/year can also require review.
- `education.study_year` preserves the declaration. `current_study_year` is unset
  for non-students and while education review is pending.

## Application date — P04

- Store a real `YYYY-MM-DD` calendar date, not a timestamp. New saves must be
  strictly after today in the device's current IANA time zone.
- The browser sends `time_zone` at submission; the server validates it. Missing or
  invalid zone context returns a recoverable error with no silent fallback.
- Recheck at submission, including after midnight or a device-zone change. Do not
  shift the saved date through UTC or daylight-saving conversions.
- An elapsed saved deadline stays visible and is flagged before new planning.
  Unrelated profile edits and initial education onboarding remain available.
- An unchanged valid date does not rewrite its recorded zone or planning revision.

## Weekly availability — P05

- Normal weekly hours must be finite JSON numbers greater than 0 and at most 168.
  Fractions are preserved as JSON numbers/MongoDB doubles without whole-hour or
  fixed-step rounding. Booleans and numeric strings are rejected.
- No budget is inferred from occupational status or missing input.
- Lowering the base budget can invalidate current/future reduced periods. Keep
  those periods unchanged, identify them, and require resolution before planning
  that uses them. Historical periods alone do not block a future plan.

## Reduced availability — P06

- Each period has a stable ID, inclusive start/end dates and a weekly-hours rate.
  Dates use Asia/Singapore independently of the deadline's device time zone.
- New/edited periods cannot end before Singapore today. End must be on/after
  start. Historical periods remain visible and can be deleted.
- Require a saved normal budget. Reduced hours are finite, at least 0 and strictly
  below that budget. Zero means no capacity on covered dates.
- Reject inclusive overlaps. Adjacent and same-day ranges are valid; editing a
  period excludes its own ID from overlap checks.
- A reduced weekly rate replaces the normal rate, rather than subtracting from it.
  Calendar weeks are Monday–Sunday; spread weekly hours over seven calendar dates
  for partial windows. With 14 normal hours/week and two days at 7 hours/week,
  capacity is 12 hours over that seven-day window. Normal capacity resumes outside
  periods. Rational arithmetic is converted to a JSON number only at the end.

## Saving, ownership and planning handoff

- Private data is owner-scoped through a revocable elo session. Google ID
  tokens are accepted only during nonce-bound account access, never directly on
  private profile endpoints. Development accounts also require explicit sign-in.
- Each changed standalone save appends one immutable snapshot in `profile_versions`.
  The unique owner and top-level `version` identify a history entry. The nested
  `profile.version` is the API revision used for concurrency and version lookups.
  It advances on changed draft answers too, so saved revisions can have gaps.
  Existing snapshots keep their original numbers.
- All writes use `expected_version`; stale writes return 409. Validation errors
  return 422 and storage failures 503. Failed/stale UI saves retain drafts.
- Planning writes additionally require an `Idempotency-Key` of 1–128 letters,
  digits, underscores or hyphens. Use a new key for new input and the same key,
  method, target and body for an uncertain-response retry. Different input with
  the same reserved key returns 409.
- Changed-write receipts commit inside profile snapshots. `profile_mutations`
  reserves keys across changed/no-op saves and records completed no-ops. An
  incomplete reservation is retryable; standalone MongoDB needs no transaction.
- Valid unchanged saves and repeated removals create no extra version/review
  changes. A replay returns the latest owner profile without reverting newer data.
- Planning forms retain drafts when loading the latest saved values, and planning
  saves preserve unrelated unsaved education input.
- Planning snapshots include source profile version, planning revision, declared
  inputs, validation zone/date, Singapore capacity date, units, inclusive bounds
  and proration rules. Optional capacity windows require both start and end.
- Missing/elapsed values and applicable period conflicts appear as readiness
  issues. Preferences are independent of initial education onboarding.
- Future Roadmap consumers must retain the snapshot and compare its source
  version/revision. Generation, scheduling and cross-service stale-plan
  notifications remain unimplemented.

## Account access, environment and verification — P09–P12, P15/P16

- Password recovery (user-requested extension): `/auth/forgot-password` normalizes
  the email and returns a generic receipt plus a random challenge ID. Only existing
  verified password accounts receive a six-digit reset email. The shared HTML
  template keeps the digits together and explains manual copying. Email clients
  control whether a native copy button appears. Google-only identities
  are never linked by email. Five requests per identity per 15-minute window use
  the existing hashed rate counters. SMTP failures remain retryable 503 responses.
- `password_resets` holds hashed challenge IDs, keyed code hashes, account ID,
  authentication mode, captured password hash, delivery state and an atomic guess
  counter. Codes expire after ten minutes with TTL cleanup and explicit expiry
  checks, allow five guesses, and cannot be used before successful delivery.
  `/auth/reset-password` validates the new-password rules and atomically replaces
  the captured password hash with Argon2id plus `password_changed_at`. Concurrent
  reset proofs have one winner; older proofs become unusable. Credential-bound
  sessions and access attempts reject old passwords after reset, including retries.
  Recovery never
  creates a private session or changes owner/profile/history. Codes/passwords stay
  in page memory and email, outside browser storage and logs.
- Profile owns accounts, sessions and verification behind `/api/v1/profile`; no
  new application microservice is introduced. MongoDB collections are `accounts`,
  `auth_flows`, `auth_sessions` and `auth_limits`. Unique identity/owner indexes
  prevent duplicate registration; TTL indexes clean
  expired flows, sessions and rate counters. Profile indexes `accounts.id` for
  session checks and `auth_sessions.account_id` for device lists and revocation.
  Device lists check the matching completed flows in one query.
- `APP_ENV` is explicitly `development` or `production`; the default is production.
  `AUTH_MODE=local_test` is development-only and uses email/password accounts in a
  separate namespace. Its chooser only prefills an email, never authenticates.
  `email` enables email/password access; `google` additionally enables Google and
  requires its public client ID in production. Invalid/missing production config
  fails startup; errors never enable local fallback. Query/header/browser mode flags
  cannot change the backend mode. Mode changes require fresh explicit sign-in.
- New email accounts require normalized, case-insensitive email and an 8–128
  character password with at least one capital letter and one special character (neither letter, digit nor space); sign-in does not apply these two rules. Passwords are not trimmed. Argon2id stores only hashes (19 MiB,
  two iterations, one lane). Per the user-requested sign-in update, an unknown
  email returns 404 and the frontend moves to `/register` with the email filled
  in; an incorrect password for an existing account returns 401.
  Unknown addresses still perform the dummy password check before the response.
  Within a 15-minute window, ten failed password checks block that source for that
  account. One hundred failed checks block the source across accounts. Ten failures
  across sources require the mailbox owner to confirm a valid password login with
  an emailed code. Existing sessions keep their expiry. The gateway throttles
  public attempt creation, completion, verification and recovery by source before
  forwarding requests. Profile accepts the gateway's client address only from its
  Compose network peer. An outer proxy must preserve distinct client addresses
  through a trusted ingress configuration for source-based limits to distinguish them.
- Google verifies audience, expiry, official issuer and the per-attempt nonce. New
  Google accounts also require a verified email claim and elo OTP verification.
  Stable `google:<subject>` identity retains existing Google-owned profiles. Earlier
  Google accounts missing email are upgraded only after that exact subject is
  verified, then complete elo OTP verification without changing their owner. Email,
  local and Google identities never auto-link by matching name/email.
- Registration keeps a prospective server-owned account ID and hashed credentials
  in the expiring verification attempt. It does not reserve a durable account or
  email identity before mailbox proof. Retry or resend within that attempt to
  continue; after losing it, start registration again. Pending candidates cannot
  sign in with a password. OTP publication creates the verified account, and an
  activation-attempt marker recovers a committed write whose response was lost.
  The same registration attempt is idempotent; concurrent proved registrations
  for one identity produce one winner and one conflict, never a session for the
  other attempt's account.
- An older unverified email/local signup may still finish verification after
  proving its original password. A fresh registration can reclaim only an exact,
  empty reservation after its own OTP proof, using a fresh account ID and owner.
  Existing profile/history, mutation receipts, sessions, capabilities
  or verification metadata make a reservation ineligible. Unknown legacy fields
  fail closed. Verified and Google accounts cannot be reclaimed; Google still
  requires its exact subject. The conditional replacement rejects concurrent
  changes and invalidates old account-bound proofs without inheriting owner data.
- Start access using random `flow_id`/`attempt_id`, an increasing generation and
  `intent`. The server returns a nonce. Complete with those IDs plus a random
  `session_token`, and either email/password (optional display name on registration)
  or a Google credential. The browser generates flow/attempt identifiers and a random
  public session marker with Web Crypto. With `X-Elo-Browser: 1`, `session_token`
  carries that marker; Profile derives the actual bearer using domain-separated
  HMAC-SHA256 over the flow, attempt and marker with the server OTP hash secret.
  Completion/verification retries derive the same credential, preserving existing
  CAS/idempotency checks. Successful verified access sets only an HttpOnly,
  SameSite=Strict `/api/v1` cookie (Secure in production); the bearer never appears
  in a JSON response or frontend storage. Non-browser clients retain explicit
  caller-supplied bearers without setting cookies.
  Provider attempts initially last ten minutes; a proved credential awaiting email
  verification has a 30-minute access window and TTL; completed flows retain a
  two-day TTL to cover their 24-hour sessions. New generations supersede old attempts.
- Completion binds account, session hash, mode and a keyed request fingerprint to
  the access attempt. Changed retries, expired/cancelled/superseded callbacks and
  cross-account verification are rejected. An identical committed request can
  recover its own result without creating another session/account.
- Email transport uses SMTP. Local development and full-stack browser tests
  use authenticated Gmail SMTP.
  Production requires an external SMTP host, authenticated STARTTLS/SSL, sender
  address and random `OTP_HASH_SECRET` (at least 32 characters). Neither OTPs nor
  passwords/mail credentials are returned, logged, stored raw in MongoDB or saved
  in browser-persistent storage. A development key may be generated per process;
  setting it in the ignored environment file preserves pending codes across restart.
- Each six-digit OTP expires after ten minutes and has at most five incorrect
  guesses across resends in that access attempt. It is bound to account/email,
  challenge ID, access attempt, mode and prospective session. MongoDB stores a
  keyed OTP hash. Resend waits 60 seconds, replaces the old challenge and is capped
  at five mail attempts per email in 15 minutes. Verification requests are bounded
  per mailbox too. Failed SMTP sends remain recoverable and never activate an
  account. Counters are reserved atomically; code publication and consumption are
  conditional, so concurrent or cancelled requests cannot enable an unrelated session.
- Successful code consumption records a keyed receipt, creates the staged account
  (or verifies its eligible existing account), then conditionally publishes its session.
  The pending credential candidate is removed after publication. A failure between these writes is safe
  to retry with the identical verification request. Only the winning code can recover
  that session; consumption cannot be replayed to create a different one.
- elo sessions last 24 hours and store only SHA-256 secret hashes server-side.
  Only public markers live in tab-scoped sessionStorage; private API responses use no-store.
  The gateway converts cookie credentials to private API bearers only when the
  browser custom header and matching marker are present. Mismatched old-tab requests
  cannot run as a newly signed-in account. Logout clears the cookie only after
  revocation, and a stale marker cannot clear a different current cookie. Legacy
  bearer-based browser storage is discarded and requires sign-in again.
  Sessions are validated before private content, after restoration/focus, every 30
  seconds and at their expiry timer. Incompatible modes, pending email/migration,
  expired or revoked sessions are rejected server-side. Existing name-only/old-mode
  credentials are not silently reinterpreted as verified email accounts.
- Logout revokes only its supplied session, is idempotent and preserves profile
  history. Delayed A retries cannot revoke B. The UI clears account/profile/drafts,
  ignores old results and broadcasts a non-secret access epoch across tabs. Failed
  termination keeps a tab-local lock across reload, with retry or explicit sign-in.
  Google itself is not globally signed out.

## Canonical routing and initial completion — P13/P14

- Profile snapshots own `onboarding_complete` and its completion timestamp. Account
  existence, populated fields, a nonzero version and client flags are never proof.
  GET distinguishes `missing`, `incomplete`, `legacy_unconfirmed` and `complete`.
  Legacy snapshots without the marker remain unconfirmed with all values intact.
- `/onboarding` presents the same profile fields in a dedicated question-by-question
  flow without workspace navigation. Protected deep links route an
  unfinished account there; completed users opening it return to `/dashboard` and
  can edit `/profile` voluntarily. Loading, expired authentication and unavailable
  profile storage are distinct. Outages offer retry instead of assuming no profile.
  Arbitrary return URLs are ignored.
- Setup sends `PATCH /api/v1/profile?onboarding_draft=true` for each answer.
  The first changed answer opens one resumable draft. Later answers replace it
  only when the owner, draft marker and API revision match. Planning preferences
  are saved separately. Completed profiles reject further draft writes.
- `POST /onboarding/complete` uses `expected_version` and an `Idempotency-Key` to
  atomically finalize the draft or insert one completed snapshot for direct setup.
  Admin history excludes drafts and earlier explicitly incomplete setup records.
  Existing records remain in storage. Retries return the canonical latest
  owner profile; concurrent stale writes conflict and cannot overwrite newer fields
  or downgrade completion. Ordinary later edits preserve initial completion.
- Students need occupational status, school category, an institution and a positive
  study year for that category. Non-students with education need category/institution,
  but no current year. Courses are optional. An explicit `no_previous_education=true`
  choice allows a non-student without category to complete; preserved out-of-context
  education remains stored without being used as current education. Hidden historic
  years cannot block that branch. Planning/CV/job/roadmap data are not prerequisites.
- Validation/conflict/uncommitted failures retain the current account's draft. For
  an uncertain Finish response the UI reads canonical state before retrying, reusing
  its request key. Successful completion is routed by the shared guard. Completion
  hints across tabs cause canonical readback; older versions/incomplete responses
  cannot replace a newer confirmed completion or redirect the next account.

## Current email registration policy

The local deployment uses `AUTH_MODE=email`: no Google sign-in button or OAuth
credentials. New email/password registrations accept any valid email address and require
OTP verification before receiving a session. OTP proves inbox access; the Gmail
sender does not restrict recipient domains. Synthetic addresses remain supported
in explicit local-test mode for automated tests.
The browser integration suite sends OTPs to aliases of a dedicated Gmail account.

## Legal acceptance and marketing consent

`app/domain/legal.py` holds the current terms and privacy versions, published by
`auth-config`. The web app submits the versions bundled with its documents.
Before changing Profile's versions, retire frontend builds that copy the IDs
from `auth-config`. Those builds could submit new IDs while showing old text.
A session refresh can replace an open workspace with the acceptance screen,
so remind users to save drafts before the switch.

Email registration requires `legal` with both current versions and
`marketing_emails`. Missing or invalid consent returns 422 and creates no
account. An outdated version also returns 422 and asks the user to reload.
Google and LinkedIn registrations may omit `legal`: the account is created with no
acceptance recorded, so `legal_acceptance_required` is true and the web app shows the
acceptance gate after sign-in. A stale or malformed `legal` is still 422. The choice is held with the pending registration and stored on the account as
`legal` (versions and `accepted_at`, the time of completion) and
`marketing_emails` once the email is verified. Login attempts ignore `legal`.

`legal_acceptance_required` is true while the account lacks either current
version. `POST /api/v1/profile/legal/acceptance` writes and reads back consent
for the authenticated account UUID, excluding accounts being deleted.
It keeps the first `accepted_at` when repeated and returns 409 for a stale
version. The marketing choice can be changed through the privacy settings.

## Expert email

Socials forwards the signed-in applicant's bearer over the private network. It
supplies a UUID `verification_id` and replaces it whenever the applicant changes
the employer or application address. Profile verifies access to that mailbox. Socials
owns the application, LinkedIn and employer review and publication decision.

- Profile normalizes the address and rejects malformed addresses. Any mailbox,
  personal or employer-owned, is accepted.
  Registration, sign-in, password reset and the account's email are independent.
- A six-digit code expires after ten minutes. A resend replaces the previous
  challenge for the same verification UUID. Retrying within sixty seconds returns
  the same delivery receipt once SMTP has succeeded. Concurrent requests still
  awaiting delivery receive 429. Failed delivery releases the claim for a retry
  and preserves an existing code and its remaining guesses for the same context.
- Separate account and normalized recipient limits permit five delivery attempts
  each per fixed fifteen-minute window across all verification UUIDs. Five failed
  guesses lock that challenge. An incorrect guess returns 400, an unavailable
  or expired challenge 409, invalid input 422, throttling 429 and a service or
  delivery failure 503.
- `expert_email_challenges` stores one expiring record per account and verification
  UUID. Its key hashes the purpose, account and UUID with the server secret. A
  delayed request for a former employer cannot replace the current challenge.
  Socials accepts only its current verification UUID. Keyed hashes bind the
  normalized address to the record and the code to the random challenge ID. The
  database stores neither the raw code nor the work address in this collection.
  Successful verification atomically replaces the code hash with a retry receipt.
  Only the same correct proof can recover a lost response before expiry. The
  expiry check is independent of MongoDB's TTL cleanup.

## Employment and profile summary

- Profile owns `employment.employer`, `employment.role`, `employment.industry` and
  nullable boolean `previously_employed`. PATCH merges supplied work fields only;
  text is trimmed, limited to 300 characters and rejects blank/control characters.
  Explicit null clears a text field. Work edits apply to Employed status, or to
  Unemployed with an explicitly true previous-employment answer. Other statuses
  retain historical details without treating them as current work.
- Entering Unemployed from another status resets the previous-employment answer to
  unanswered unless supplied explicitly. Never infer it from retained work details.
  A false answer preserves historical details but hides them and prevents work edits.
- Initial completion requires company, role and industry for Employed, or Unemployed
  with previous employment. Unemployed users must explicitly answer yes/no first.
  The UI asks each question separately before education. Existing completed profiles
  stay completed; missing new fields can be added in ordinary editing.
- Public `/companies` and `/industries` searches use bundled reference JSON with
  case/accent-insensitive matching, query length up to 150 and limit 1–100. These
  suggestions never restrict accepted profile text. Search is independent of MongoDB
  and external network services; failure does not prevent manual entry.
- `/profile` is a summary with inline editing, save and cancel. `/profile/edit`
  remains available for direct links and planning preferences. Student status alone
  permits a study-year row; its value uses canonical current-study-year context.
  Non-students see last education; employed users see current employment, and unemployed users with a confirmed work history see previous employment.
- `auth-config.development_tools_enabled` comes solely from the validated server
  environment. It is false in production, including when browser/query flags ask
  otherwise. The development onboarding replay never PATCHes a profile, posts
  completion or clears the canonical completion marker. No reset endpoint exists.

## Synthetic product feedback

The [development demo](FEEDBACK.md) requires all five values at startup.
`APP_ENV=development`, `AUTH_MODE=local_test`, `ELO_SYNTHETIC_TEST_FIXTURES=1`,
`STRIPE_PAYMENTS_ENABLED=false` and `PRODUCT_FEEDBACK_ENABLED=1` enable
`auth-config.product_feedback_enabled`. Missing or different values disable intake.
The Settings card also requires a verified tester with current legal acceptance.
The POST uses the session account ID and server UTC. Extra fields, blank text
and more than 2,000 trimmed characters are invalid.

`product_feedback` holds one report per unique owner and mutation ID. The
receipt is a random UUID. A digest bound to it distinguishes edited retries,
including edits hidden by masking. A provisional record has no prose and
expires after ten minutes. Publication requires an owner recheck and a
conditional update. A retry of identical input returns the stored receipt.
Different input with the same ID returns 409.

The private review app has a separate local credential and a collection-only
MongoDB role. It rejects unrelated requests, asks about unknown symptoms
and escalates suspected privacy, payment or access incidents locally. These
paths call no tools or models. For supported symptoms, all the requested
reads must pass the same area and symptom checks before a batch executes.
Help is limited to the relevant catalogue entry. Only investigation of a
returning notification or missing study block permits local issue searches.

An optional one-shot Decisions process can veto a bundled fixture. No browser
request can submit a screening or choose a provider. Only the trusted launcher
can supply a successful check to the private demo process. It binds that check
to the exact bundled area and text. The local investigation and review rules
still apply. A rejected or unavailable check creates no report.

The private review app runs a read-only investigation. A report moves from
new to running to proposed or failed. A new run replaces the proposal and
increments the revision. A running investigation can be reclaimed after
45 seconds. Approval checks the displayed revision, proposal, action and
target, repeats the evidence reads and revalidates policy. Proposals from
before the scope check require a new run. Approval and
rejection compete for one atomic decision. Approved issue events project the
local board. Creating an issue reserves the one supported creation topic
with a partial unique index. Rejection has no issue effect. An uncertain
write requires readback before success.

After the existing cross-service purge succeeds, deletion fences new
submissions, removes the tester's reports with their decisions and traces,
and invalidates dependent reviews through their receipt references. A late
worker cannot upsert anything. The one-use `deletion_feedback` mechanism
is independent. No reporter messages, tracker operations or automatic model
calls are made.

## Graduation year and larger employer directory

- `education.graduation_year` is a nullable strict integer, 1900 through the current
  year in Singapore. It can be edited for Unemployed + `previously_employed=false`
  with a selected last institution. Other statuses retain historical values but
  cannot change them or display them as current information.
- This branch asks graduation immediately after school, before optional course.
  Initial completion requires the year when education applies; explicit no previous
  education skips it. Existing completed accounts remain completed. Ordinary edits
  can clear it; a changed school marks retained graduation information for review.
  The profile summary/editor use the same versioned Profile API and MongoDB history.
- Company suggestions use the bundled employee-ranked Wikidata snapshot; name
  search preserves that ordering for typed queries. Empty or whitespace-only queries
  sort the full directory alphabetically by normalised name before applying the
  result limit. Responses return a bounded list, not the entire file.
  Latest dated non-deprecated counts take priority over older/undated observations.
  Dates, country codes and provenance stay in the snapshot. Identical names are
  deduplicated; flagged outliers remain searchable without a ranking count. These
  are approximate historical reference counts, not a live global employer ranking.
  See [snapshot sources and refresh](app/data/README.md#employment-reference-snapshot).

The Singapore employer supplement also retains businesses without employee counts.
Its reviewed seed IDs and country/headquarters source queries live alongside the
reference snapshot. Refresh preserves these names and their Singapore-source flag;
unknown headcounts sort after known counts. The public search response remains
`id`/`name`; reference metadata is not stored in user profiles or MongoDB.

## Guided skills profile

`GET /api/v1/profile/skills-profile` reads the authenticated account's structured
manual profile. `PUT` accepts `expected_version`, a UUID `mutation_id`, `status`
(`draft` or `saved`), `areas` and `entries`. The shared schema is
`elo_shared.skills_profile`; the published API schema is in `contracts/api/profile.yaml`.

The profile is embedded in the existing account, independently versioned from
onboarding and ordinary declarations. It contains up to 40 work, project,
education or interest entries. Entry fields and per-skill dimensions distinguish
answered, unknown, skipped and not-applicable; an absent field has not yet been
answered. Answered values retain bounded original statement quotes and conversation
turn identifiers. Interests alone do not establish skills. Historical institutions
and work entries do not silently overwrite onboarding's current/last background.

The CV conversation harness chooses missing fields, asks model-written questions,
interprets answers and separately checks semantic support. Equivalent wording is
accepted; source identifiers, value shapes and bounds remain strict. Profile
persists owner declarations rather than independently verified ability or job fit.
Users can save partial profiles; unknowns never become zero proficiency.

Draft writes preserve existing published capabilities. Explicitly saving publishes
supported manual skills through the existing account `capability_declarations`,
with stable `source_entry_id` identities. Per-experience dimensions remain in the
structured profile; descriptions feed existing assessment inputs. No second skill
collection or fake uploaded CV is created. Repeated saves do not advance the
capability revision unless declarations actually change. Ordinary declarations,
additional descriptions and explicit CV attachments survive subsequent saves.
Removing a structured skill removes its generated support only on the next
explicit save; independently attached user descriptions remain as a standalone
declaration. Raw conversation history remains CV-owned.

The complete write is capped at 384 KiB, descriptions are never silently truncated,
and the existing 100-declaration limit applies on publication. Account CAS checks
both profile and capability mutation markers/revisions so a concurrent declaration
cannot be overwritten. Namespaced `skills-profile:` receipts reuse the existing
`capability_mutations` operational ledger; publication acknowledgement loss replays
the exact stored candidate. Stale revisions require reconciliation, never blind
replacement. Unrelated account, authentication and planning fields are preserved.

### Optional legacy history cleanup

Run `python -m app.compact_history` inside Profile to preview eligible setup
versions and completed mutation payloads. The default mode only prints counts
and a digest. Deploy draft support first and pause writes during cleanup.

Pass a Fernet key on the first line of standard input with `--backup` and
save the encrypted output securely, separate from the key. To apply, supply
`--apply PREVIEW_DIGEST` with the key followed by the encrypted backup on
standard input. The command checks the backup and live records against the
preview, removes superseded setup answers, marks the latest eligible unfinished
answer as a draft, and clears completed retry payloads. Each write checks the
original record. An interruption can leave partial progress. Retain the original
backup and repeat preview and backup before retrying.
