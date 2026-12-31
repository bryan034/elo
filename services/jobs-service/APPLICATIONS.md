# Applying from Jobs

Real roles always open the employer’s site. This development pilot adds one local test employer and a request builder for the documented subset of Greenhouse forms. It has no live submission transport, employer credentials or automated browser actions.

## Try the local receiver

1. Use a disposable stack with the [development override](../../docs/setup.md#development-events-and-applications). It sets `APP_ENV=development` on Jobs and `NEXT_PUBLIC_ELO_APP_ENV=development` on the frontend. The override defaults `ELO_JOB_APPLICATIONS` to `true` and passes its value to Jobs and to the frontend as `NEXT_PUBLIC_ELO_JOB_APPLICATIONS`. Only the exact value `true` enables the test employer in development. Production builds disable the Jobs workspace, including the pilot.
2. Sign in with a synthetic account and complete onboarding. Free works. Open **Search Jobs → Find jobs → Show test jobs**. No employer search, paid subscription or model key is needed.
3. Choose a role at **Orchard Labs (test employer)**. Save it for later or select **Apply with elo**. For a new account choose **Load sample CV**. This uses the ordinary Free CV allowance. The page checks for completion briefly, then offers a manual refresh. Choose the original file explicitly.
4. Use fictional details and a reserved email such as `alex@example.test`. Only accounts with a test-domain address can supply prefilled names and email. Check the name order. Answer work eligibility, sponsorship and the open question yourself. Review the local processing notice and confirm that all data is synthetic.
5. Select **Review application**. Inspect the employer, posting, names, address, every answer, original filename, neutral attachment name and size. The optional download verifies the reviewed digest. Editing requires a new review and a new final confirmation. Reviews expire in ten minutes. If the review expires, the CV changes or elo cannot verify your account or CV before sending, use **Check answers again** to keep your entries in the open dialog. Wait for an unavailable service to recover before retrying. A CV error also requires choosing the file again. Review the updated details and confirm again. Closing the dialog clears your answers.
6. Confirm and select **Submit test application** once. The only receiver is an in-process function. It checks the private synthetic key, request, file and answers. No HTTP submission leaves the process. No application answers or CV bytes go into the tracker.

| Test role | Receiver behaviour | Visible outcome |
| --- | --- | --- |
| Data analyst intern | Accepts a valid application and issues a matching local receipt | Applied in Applications, dated in Singapore. Later status changes are self-reported. |
| Product design intern | Declines the request | Remains in Saved with no receipt. A new review is needed for another attempt. |
| Software engineer intern | Loses the acknowledgement | Remains in Saved with uncertain delivery. A second submission is blocked. |

An uncertain delivery should never be retried on a timer, reload or gateway failover. Check the tracker first. Removing a received or uncertain test record does not clear duplicate protection. A development Jobs reset clears all the owner’s tracked jobs and attempts, including unrelated saved jobs. Use a disposable account. Account deletion covers both collections. The [specification](SPEC.md#local-application-pilot) describes storage and concurrency.

The test-domain check and declaration reduce accidental use of real data. They cannot identify every personal detail inside free text or an uploaded file. Use the built-in development sample. Production policy and real employer behaviour are unchanged.

## Provider assessment

Reviewed 30 December 2026, Singapore time. The [configured registry](app/sources.json) has 40 boards, including 25 Greenhouse, 9 Ashby and 6 Lever. Board counts do not measure open Singapore vacancies or employers that authorise elo to submit. Start partnership discussions with one willing Greenhouse employer. All providers remain external until an authorised integration passes the release checks below.

### Greenhouse

The [Job Board API](https://docs.greenhouse.io/job-board.html) exposes public listings and the form for a specific job post through `GET /v1/boards/{board_token}/jobs/{id}?questions=true`. The ID identifies the post, distinct from the internal job ID. Reject prospects, expired posts, unpublished boards and mismatched IDs. A write to the same post requires Basic authentication with a Job Board key. An employer user with permission to manage those credentials must [issue a key for the integration](https://support.greenhouse.io/hc/en-us/articles/13446638483355-Create-a-job-board-API-key-for-an-integration). Public read access provides no such grant.

The [offline adapter](app/greenhouse_applications.py) builds the documented GET and POST requests. Its automated tests use synthetic replies. It accepts first name, last name and email, optional phone, text and textarea questions, numeric single-select options and one original CV. It handles the alternative résumé text field by using the file. It validates lengths, choice IDs including zero and mandatory answers. For JSON upload it sends base64 `resume_content` and `resume_content_filename`. A real integration could instead use multipart. Only the local receiver consumes a built request.

Location fields can require coordinates and country details. Compliance, demographics, processing versus retention consent, AI disclosures, multipart questions, extra documents and unsupported controls need individual handling. The adapter rejects these forms. Keep them on the hosted site until their full wording, dependencies, options and accessibility have been verified. Ask Greenhouse and the employer for supported post types, spam controls, test access, a definitive success and failure schema, duplicate lookup, throttling and retry semantics. The documentation warns of rate limits. No dependable numeric write quota, idempotency guarantee or receipt format was verified for this endpoint. The synthetic receipt is elo-specific.

#### Public form check

On 30 December 2026 (Singapore), a read-only check queried all 25 configured Greenhouse boards. Each returned HTTP 200. For each board we selected the first post with Singapore in the location name, a numeric post ID and an internal job ID. Moloco and Roblox had no match in that snapshot. All 23 selected forms returned HTTP 200 and the adapter kept all 23 on the employer site. No application, applicant data or credential was sent.

Every sampled form included data compliance information. Eighteen included a file field in addition to the CV, 17 included location questions, eight had demographic questions and two supplied an AI disclaimer. These counts overlap and include optional controls. A single post per board cannot establish coverage across all vacancies. The examples below illustrate why the adapter declined to handle those forms.

| Board and public form at the time of the check | Additional sections detected |
| --- | --- |
| [Airbnb](https://boards-api.greenhouse.io/v1/boards/airbnb/jobs/8463123?questions=true) | Location questions and data compliance |
| [Anthropic](https://boards-api.greenhouse.io/v1/boards/anthropic/jobs/5391381008?questions=true) | Data compliance |
| [Asana](https://boards-api.greenhouse.io/v1/boards/asana/jobs/8350821?questions=true) | Location, demographic questions and data compliance |

The [Thunes form](https://boards-api.greenhouse.io/v1/boards/thunes/jobs/7793472003?questions=true) was the only sample where the parser could read every ordinary question. Location, data compliance and the AI disclosure still excluded this form. It is a useful example for evaluating a future integration. No employer has granted submission access through this check.

These links can expire. Before enabling any real employer, test its exact form and consent requirements with that employer. An API key alone is insufficient.

### Lever

The [Postings API](https://github.com/lever/postings-api) exposes published roles and an `applyUrl` on the global or EU host. Its public interface omits custom questions. An employer Super Admin must provide a write key. The posting application requires name, email and employer-required fields. Matching email addresses can merge records. Send a résumé as multipart and distinguish storage, marketing and other consents. A success includes `ok` and an application ID.

Lever describes throttling over two application POSTs per second, subject to change. It calls for queuing on 429 or directing applicants to its hosted form. Use the hosted form until the employer can supply the exact required questions and confirm regional routing, consent text, spam prevention, applicant emails and a safe rejection versus unknown-delivery policy.

### Ashby

The [public posting feed](https://developers.ashbyhq.com/docs/public-job-posting-api) provides published roles and apply URLs. Respect `isListed`. The [form definition](https://developers.ashbyhq.com/reference/jobpostinginfo) requires `jobsRead`. [Submitting](https://developers.ashbyhq.com/reference/applicationformsubmit) requires `candidatesWrite`. Explicitly disable submission to unpublished posts because the option defaults to permitting it.

The [custom careers guide](https://developers.ashbyhq.com/docs/creating-a-custom-careers-page) maps responses by field path and supports multipart attachments or upload handles. Optional surveys may require separate requests after submission. Inspect validation results and blocked applications even on HTTP 200. Confirm scoped access, survey handling, limits, upload retention and definitive duplicate checks with the employer. Keep hosted apply while these are unresolved.

### Other Singapore options

- [SmartRecruiters Application API](https://developers.smartrecruiters.com/docs/application-api) offers configuration, screening questions, privacy information, submission and status lookup. OAuth integrations need `candidate_applications_manage`. Investigate [partner onboarding](https://developers.smartrecruiters.com/docs/partners-overview), employer installation, conditional questions, local inventory, limits and pricing before adding it.
- [Apply with SEEK](https://developer.seek.com/use-cases/apply-with-seek) can prefill a partner-hosted form using a candidate-authorised SEEK profile. It requires a partner token, hirer relationship and certification. [Optimised Apply](https://developer.seek.com/use-cases/application-export) exports existing SEEK applications. Neither establishes permission to submit arbitrary Jobstreet Singapore postings. Confirm current [partner requirements](https://developer.seek.com/), commercial terms and Singapore availability.
- No public third-party application write was verified for MyCareersFuture. Review the [terms of use](https://www.mycareersfuture.gov.sg/terms-of-use/) and approach Workforce Singapore for explicit access before considering an integration. No scraping, Singpass automation or candidate-session replay. Adzuna remains excluded.

## External release

No per-application fee or free commercial entitlement was established by the technical documentation above. Obtain written provider and employer approval for commercial listing use, authorised boards, territories, write access, support, fees, volume limits, certification, testing and revocation. Budget separately for compliance work, security reviews, abuse controls, operational support and reconciliation. Obtain a quote before committing to any provider.

The [current legal copy](../../apps/frontend/src/features/legal/documents.ts) promises employer-site applications, self-reported statuses and no sharing of CVs or profiles with employers. Those promises still describe the production product. Changing a flag cannot activate real delivery. Before a separate release:

1. Review terms section 5, the Privacy Jobs data row, purpose and sharing text, overseas transfers, retention, deletion, user rights and the AI disclosure. Name the receiving employer and ATS at review. Explain the selected original, contact fields, answers, consents, timestamps and receipt, the purpose of each use, and who controls downstream copies. Keep research, skill assessments, notes and other CVs out of the payload.
2. Present provider-specific notices before collection. Separate mandatory processing from optional retention, demographic, marketing and talent-pool choices. Leave every legal and eligibility answer unset. Provide edit, cancel and explicit one-time submit actions. Recheck the live form, posting and original before dispatch. Treat an employer acceptance as proof of receipt only.
3. Have qualified Singapore advisers review [PDPC data protection obligations](https://www.pdpc.gov.sg/-/media/Files/PDPC/PDF-Files/Resource-for-Organisation/Data-Protection-Obligations-under-the-PDPA.pdf) including notice, consent or another applicable basis, accuracy, retention, transfer safeguards, access, correction, withdrawal, security and incident response. [MOM licensing guidance](https://www.mom.gov.sg/employment-agencies/eligibility-and-requirements/who-needs-to-get-a-licence) covers processing job applications and collecting résumés, and lists an exemption for wholly web-based portals. Confirm whether elo’s actual service qualifies before launch.
4. Agree controller and processor roles, data locations, subprocessors, deletion paths, retention periods and exceptions with each partner. Explain that removing a tracker entry or deleting elo cannot recall an employer’s copy. Provide a route to contact the employer about withdrawal or correction. Version and approve notices and required consent evidence before enabling writes.
5. Require per-employer allowlists and scoped server-side credentials, rotation and immediate revocation, approved staging tests, file scanning, request limits, abuse prevention, redacted logs, payload-free analytics, an incident owner and a verified reconciliation process. Never resend an ambiguous attempt automatically. Preserve the employer-site fallback wherever authorisation or form support is incomplete.

Suggested future review copy, subject to approval:

> Send this original CV and the answers shown above to [employer] through [provider] for [role]? The employer’s privacy notice explains how it uses your information. You can edit or cancel before sending. Removing this record from elo will not withdraw your application or delete the employer’s copy.
