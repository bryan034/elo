# MongoDB service storage

The active stack uses a [separate database and scoped user per data-owning service](../../docs/setup.md#renamed-installations). Profile initialization handles fresh volumes; the idempotent `mongodb-career-init` job creates missing Career/CV users on existing volumes without resetting credentials or data. Root credentials belong only to MongoDB and its setup job, never application services. See [application setup](../../docs/setup.md).

## Ownership

Profile's existing `accounts` collection is the logical `users` authority, retaining UUID account IDs and manual declarations. CV owns saved `cvs`, processing/history, explicit `cv_selections` and private bounded `cv_conversations`. Career owns canonical `career_goals`, public `interview_research`, operational `career_state`, research jobs and checkpoints.

Assessment owns `skill_gap_analyses` and `roadmap_assessments` in `elo_assessment`. Roadmap owns plans and progress in `elo_roadmap`. The `mongodb-planning-init` job sets up both users. Dashboard remains stateless. Review is planned.

Jobs owns private `job_applications`, erasure records and development pilot attempts in `elo_jobs`, set up by `mongodb-jobs-init`. It fetches public listings live and ignores legacy `job_postings` and `job_sources` collections.

Services access foreign records through authenticated APIs. CV IDs remain UUID strings; Career's internal CV projection also accepts existing ObjectId references without remapping. Career-owned goal/research identities remain ObjectIds. There is no account or CV-ID migration.

Socials owns member profiles and photos, expert listings, connections, messages, schedules, bookings and reports in `elo_socials`. The `mongodb-socials-init` job creates its scoped database user.

Notification owns in-app `notifications` in `elo_notification`, keyed by the Profile account ID. The `mongodb-notification-init` job creates its scoped database user.

## Canonical goal and historical compatibility

`career_state` holds the current canonical goal pointer/workspace. The version-specific `cv_confirmation` stamp records goal ID/version, selection version, projection hash and confirmation time; bounded receipts support exact retries. Automatic Career saves do not implicitly confirm CV context. A changed goal or selection invalidates the stamp on reads, while earlier CV answers stay source-bound.

Older UUID reviewed-target records and their selection metadata remain historical data, outside the active canonical flow. Canonical history queries filter record shape instead of validating legacy records as new goals. Career's one-off stored-shape upgrade drops the retired unique `(user_id, create_key)` index; see [setup](../../docs/setup.md#career-stored-shape-upgrade). No index drop, data deletion or automatic historical-target conversion is required.

## Local persistence and setup

MongoDB data persists in its named `/data/db` volume. Preserve stored passwords when reusing it; changing configuration does not change a database user's saved credential. Apply missing service-user setup through the existing one-shot initialization job. Do not use volume deletion as a setup or migration step. Private standalone local MongoDB operations use atomic document updates and version checks rather than assuming distributed transactions.

Agents use separate disposable projects/databases with explicit synthetic settings. MongoDB 8 checks need a compatible Docker/runner kernel; local functional validation on MongoDB 7 is reported separately and does not establish intended-version compatibility. No workaround should silently bypass MongoDB's startup guard or change host settings.

## CV originals and history

CV keeps new private PDF/DOCX originals in `cv_originals`, one document per CV, until CV or account deletion. No API exposes a file URL or full parsing text. The CV worker respects processing leases when removing legacy originals with an expiry. Expired originals require re-upload. Saved conversation segments do not automatically expire and are separate from factual CV versions.

## Production proposal

Atlas may provide external managed MongoDB storage with service-scoped credentials; application hosting remains separate. It would not use the local data volume. Index/topology choices must be validated against the deployed environment. See the [collection diagram](../../docs/architecture/diagrams/mongodb_collections_uml.mmd) and owning service contracts.
