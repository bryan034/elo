# MongoDB service storage

The stack uses one private MongoDB server with seven databases. Each service has a `readWrite` user scoped to its own database. Root credentials stay with MongoDB and its setup jobs. See [application setup](../../docs/setup.md#mongodb-image-compatibility).

## Ownership

| Service | Database | User | Bootstrap |
| --- | --- | --- | --- |
| Profile | `elo_profile` | `elo_profile` | `init-profile.js` on first start |
| CV | `elo_ingestion` | `elo_cv` | `mongodb-career-init` |
| Career | `elo_career` | `elo_career` | `mongodb-career-init` |
| Assessment | `elo_assessment` | `elo_assessment` | `mongodb-planning-init` |
| Roadmap | `elo_roadmap` | `elo_roadmap` | `mongodb-planning-init` |
| Jobs | `elo_jobs` | `elo_jobs` | `mongodb-jobs-init` |
| Socials | `elo_socials` | `elo_socials` | `mongodb-socials-init` |

Profile's `accounts` collection is the logical `users` authority, retaining UUID account IDs and manual declarations. CV owns saved `cvs`, processing history, explicit `cv_selections` and private bounded `cv_conversations`. Career owns canonical `career_goals`, public `interview_research` and operational `career_state`, research jobs and checkpoints. Assessment owns evaluations and closing plans. Roadmap owns plans, study sessions and progress. Jobs keeps private `job_applications` and fetches public listings live. Socials owns expert profiles, schedules, booking and credit wallets, and reports. Dashboard remains stateless.

Services access foreign records through authenticated APIs. CV IDs remain UUID strings; Career's internal CV projection also accepts existing ObjectId references without remapping. Career-owned goal/research identities remain ObjectIds. There is no account or CV-ID migration.

## Canonical goal and historical compatibility

`career_state` holds the current canonical goal pointer/workspace. The version-specific `cv_confirmation` stamp records goal ID/version, selection version, projection hash and confirmation time; bounded receipts support exact retries. Automatic Career saves do not implicitly confirm CV context. A changed goal or selection invalidates the stamp on reads, while earlier CV answers stay source-bound.

Older UUID reviewed-target records and their selection metadata remain historical data, outside the active canonical flow. Canonical history queries filter record shape instead of validating legacy records as new goals. Career's one-off stored-shape upgrade drops the retired unique `(user_id, create_key)` index; see [setup](../../docs/setup.md#career-stored-shape-upgrade). No index drop, data deletion or automatic historical-target conversion is required.

## Local persistence and setup

The server and four initialization jobs use [MongoDB 8.3.18](https://www.mongodb.com/docs/manual/release-notes/8.3/) from the official Docker image. The [Compose file](../docker/compose.yaml) pins the multi-platform index `sha256:cfdf8c0faa29e1c50bc05925ce0851a5f358c43fe0ae352f605e6c17b1969b7b`. Its Linux amd64 manifest is `sha256:0bc9441b65b004f7d73b7d443655b8847dec947078f4fdbe8b734a55987b1325`.

The logical `profile_data` volume mounts at `/data/db`. Its Docker name is `<project>_profile_data_83`. A first boot here starts empty and leaves existing 8.2 data on `<project>_profile_data`. Review the [separate migration guidance](../../docs/setup.md#mongodb-image-compatibility) before reusing an installation. Never delete or repoint a prior data volume to test a different binary.

Preserve stored passwords when recreating containers. The one-shot jobs create missing users and check their credentials without changing existing passwords. Use the [isolated bootstrap test](../../docs/testing.md#mongodb-bootstrap-and-isolation) on each target kernel to check restart persistence and cross-database denials.

## CV originals and history

CV keeps private original PDF/DOCX bytes in `cv_originals`, one document per CV, for the documented retry window. No API exposes a file URL or full parsing text. The CV worker removes expired originals while respecting processing leases, so expired originals require re-upload. Saved conversation segments do not automatically expire and are separate from factual CV versions.

## Deployment scope

The single-host rehearsal uses the private standalone MongoDB service. Moving to managed Atlas storage would require separate credential, topology and migration decisions. See the [collection diagram](../../docs/architecture/diagrams/mongodb_collections_uml.mmd) and owning service contracts.
