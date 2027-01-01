# Jobs service

Find Singapore jobs from public employer boards and track them in `elo_jobs`. Real applications stay on employer sites. The optional [development pilot](APPLICATIONS.md) accepts synthetic applications locally. No employer receives a CV, profile or application from elo.

## API by feature

All endpoints below are under `/api/v1/jobs` and require a verified account with completed onboarding.

| Feature | Available endpoints |
|---|---|
| Search and filter | `GET /search` accepts keywords, filters, `sort` (newest or recommended), cursor and limit. `GET /filters` returns values and counts. `GET /postings/{identifier}` reads one listing. |
| Search elsewhere | `GET /external-searches?q=` returns search links for Prosple, Huzzle, LinkedIn and Indeed. Only the keywords go into the links, and elo reads nothing from those sites. |
| Track jobs | `GET /applications` lists saved jobs and applications. `POST /applications` saves a listing. `POST /applications/link` saves a pasted link. Both saves are safe to repeat. `PATCH /applications/{identifier}` edits status, dates and notes. Updates and `DELETE /applications/{identifier}` require `expected_version`. |
| Development test employer | `GET /pilot/postings` lists local roles. `GET /pilot/postings/{identifier}/form` reads questions and the owner's ready CV choices. `POST /pilot/postings/{identifier}/review` prepares a ten-minute review. `POST /pilot/postings/{identifier}/submit` requires explicit confirmation of that exact review. |

External submission, automated answers, fit scores and outbound alerts are unavailable. [Integration research and privacy review](APPLICATIONS.md#external-release) explain the remaining permissions.

## Filters

| Filter | Source | Limit |
|---|---|---|
| Keywords | Title, employer, department and description terms | Experience words such as junior affect order only. Recommended ranks keyword matches in the title first, then available goal and skill evidence. Newest orders by published date. |
| Job type | Provider field; a title naming an internship or graduate role takes priority | Roles with no stated type are labelled "Not stated" |
| Date posted | Provider's published date; unknown dates are excluded from date filters | Application deadlines are shown when supplied, but providers rarely supply them, so there is no deadline filter |
| Industry | Assigned per employer in [`sources.json`](app/sources.json), because providers do not supply it | One industry per employer |
| Work arrangement | Provider field, then location text | Roles with no stated arrangement are labelled "Not stated" |
| Employer | [`sources.json`](app/sources.json) | Only configured employers appear |

## Listing sources

Searches fetch public Greenhouse, Lever and Ashby boards at request time without an API key. There is no pre-populated listing database or scheduled worker. The reviewed employer registry is [`sources.json`](app/sources.json); edit it and rebuild `jobs-service` to change coverage. Overlapping search, filter and posting requests share one in-progress provider read per service process, with at most eight boards fetched concurrently. Once that read finishes, the next request fetches fresh data; completed listings are not cached. Partial failures are reported alongside results; total provider failure returns 503.

MongoDB stores private snapshots, status history, dates and notes. Development adds local receipts and duplicate protection. Existing records remain readable. Check availability on the employer site.

Only an excerpt and an unordered word index are held transiently, not the full description, and users read the full job on the employer's site. See [SPEC.md](SPEC.md) for the rules and [Commercial terms](SPEC.md#commercial-terms) for what is still unconfirmed.

See the [production contract](../../contracts/api/jobs.yaml), [development contract](../../contracts/api/jobs.development.yaml), [tests](tests/README.md) and [setup](../../docs/setup.md#jobs-service).

## Account deletion

Private `DELETE /internal/v1/jobs/account` (called by Profile) erases the owner's tracker records and any test attempts, even when the pilot is disabled.

## Private admin reports

`POST /internal/v1/jobs/admin/records` returns saved job summaries and application status for one account to Profile. It excludes test records, requires a separate records token and has no public gateway route.
