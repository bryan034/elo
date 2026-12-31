# Opportunity Intelligence

Career researches a saved goal in five categories: interviews, internship experience, career
progression, conversion outcomes, and company and team culture. Before retries, a fresh run
makes one model request per category, up to five. A single-category refresh requests only
that category, even on a cache miss. The other categories keep their results from the same
target when available, or stay incomplete until requested.
CV upload and personal gap analysis are outside this feature.

## One run

```mermaid
flowchart LR
  A[load_context] --> B[research categories] --> C[summarize] --> D[validate_persist]
```

1. **Load.** The durable job holds the public opportunity, the requested categories and the goal's
   skill names. Research starts only after the goal is saved. Saving a JD makes no research request.
2. **Research.** `SourceAPIs.cited_answer` sends one OpenAI Responses API request per category. It uses
   `CAREER_RESEARCH_MODEL`, the native `web_search` tool and `max_tool_calls=1`.
   Each category has a 20,000-token budget per explicit attempt. The worker runs up to two
   pending categories at once and checks the selected goal before starting each pair.
3. **Summarize.** Python picks overview references from the saved findings. No model call is made.
   Career chat also formats its overview from this report's saved goal and cited findings.
4. **Validate and persist.** Python validates the report and saves it as an immutable
   `interview_research` revision, then attaches it to the goal if the goal is still current.

The worker records dispatch before sending a request. It saves the parsed answer before it builds the category result. On recovery, it uses a saved answer to finish the category. If dispatch was recorded without an answer, the category fails so an explicit retry can decide whether to ask again. On a provider rate limit, the worker saves any successful result in the pair and waits until the latest retry time before starting more requests.

Retry keeps the same run and reopens requested categories with `failed`, `partial` or interrupted `running` status. Completed categories, citations and skill ratings stay saved. Once the remaining categories finish, Career prepares and attaches a new report revision.

## The request

The system message and the parser are in `app/ai/opportunity_contracts.py`. It lists only the
requested fields and the search topics for the requested categories. The user message holds the
employer, role, field, location, seniority, employment type, recruitment year and, for interview research, up to 20 goal skill names (required first, then preferred, then the rest), each
followed by up to four of its learning-item names in brackets as hints. It never holds the JD text,
the job URL, employer wording about a skill, learning reasons, CV data or user text.

Pay follows the employment type. An internship asks for the intern pay range and the graduate pay
range per month. Every other type asks for the expected monthly pay range for the role and seniority,
searches for the role's salary range and benefits, and never asks for intern pay. Pay is written as
a monthly range with currency, year and source; a single reported figure stays its own line and is
never widened into a range. The prompt names salary guides to prefer (MyCareersFuture, NodeFlair,
Glassdoor salaries, Levels.fyi, Singapore MOM wage tables); a market range from a guide is
`general` or `related_role`, and `exact` only when the page names the employer. When the pages do
not describe this role's rounds, the same search covers similar roles at the same company
(`related_role`), then similar roles at similar companies in the same location.

Native OpenAI web search rejects JSON mode, so the answer is one line per fact or skill:

```text
F1 | field | scope | origin | confidence | round | conflict | fact ([site](https://page))
S1 | depth | example [F1]; example | tier | F1, F3 | reason
```

- The provider annotates each distinct URL once. A fact counts only when its link equals an
  annotated URL.
- A fact needs eight columns, a requested field, valid scope, origin and confidence labels, and at
  most 240 characters. An invalid line is dropped and counted without affecting the others.
- A round is kept only on interview fields, numbered 1–10. A name longer than three words is
  dropped, and one round keeps one name, so new reports never need the round-title model call below.
  The prompt asks for one `recruitment_stages` line and one `round_gap` line (the wait before the
  next round) per round, numbering every stage the pages
  describe in hiring order, so the interview tab can show each round separately.
- A skill line writes the expectation before the tier: a plain-text depth of understanding of at
  most 300 characters and two distinct semicolon-separated example names of at most 80 characters.
  The parser keeps the first two examples in model order. Saved expectations can hold two to five
  examples. An example ending in an accepted fact such as `[F3]` keeps that fact. The line also needs a
  listed skill, a tier (`core`, `supporting` or `peripheral`) and a reason of at most 300
  characters, and cites up to two accepted facts. An invalid line drops only that skill, which then
  counts as supporting with no expectation.
- A skill that has sub-skills is listed with them and their importance; the depth and examples are
  written from those sub-skills, essential ones weighing most.
- When the answer stops at its length limit, its last line is dropped.

## Findings and evidence

Each request produces findings for its own category. A field such as `work_life_balance`
can appear in both internship experience and culture, and both searches may cite the same
page. When resuming a legacy job with one saved answer, Career distributes each fact to all
pending categories that request its field. The evidence is the search model's own summary
of the page. Each quote is therefore stored as
`Search model summary of this page, not a quote: <fact>` and must occur in its saved source.
Source-backed findings are not a guarantee that the source is right.

Python applies these rules to each fact:

- `exact` scope needs the employer's name in the page title or the fact, otherwise the finding
  becomes general with low confidence.
- Full-time or permanent-employee reports on an internship goal become `related_employment` with
  low confidence.
- `official` and high-confidence labels need a page known to be official. Without one they become
  third-party and medium.
- Without an employer, every finding is general with low confidence.
- Pages on private hosts or with credentials in their address are rejected.

Repeated facts merge their citations. Conflicting figures stay separate and are never averaged.
Each field keeps three sources for pay (`compensation`, `conversion_salary`), two for other facts
(conversion figures and process stages) or four (reviews and experiences), preferring different sites, exact scope and higher confidence. A category
keeps at most 20 findings. A refresh adds to the category's saved findings and sources.

Skill tiers and their expected depth feed competence targets (see
[the specification](SPECIFICATION.md#role-competence-targets)). `employer_demand` is the goal's
stored wording for the skill, not model text. Examples and finding IDs come from the cited facts.
Each rating keeps its `expectation` (depth and example names with the finding they cite). When a
run finishes for the goal's current target revision, Career writes each expectation into the goal
skill of the same name with the cited finding's source URL, bumping only that skill's version and
logging one `research` change (see
[the specification](SPECIFICATION.md#role-competence-targets)). Refreshing interviews can
update skill ratings. Other category requests send no skills and reuse saved ratings when available.

## Outcomes and recovery

| Result of the request | Category status | `outcome` / `error_code` |
|---|---|---|
| Facts for the category | `completed` | `findings_found` |
| An answer without any lines | `completed` | `no_relevant_sources` |
| Text without an accepted fact | `completed` | `validation_failed`; its fields are listed as missing |
| Connection timeout | `failed` | `provider_failed` / `source_timeout` |
| Any other failure | `failed` | `provider_failed` / `source_unavailable` |
| OpenAI HTTP 429 rate limit | `running` | Retries after the provider cooldown |
| Research budget exhausted | `failed` | `provider_failed` and `research_budget_exhausted` |

A category with earlier findings keeps them; after a provider failure it reports `partial`. A global failure ends the run with
`research_timeout`, `research_validation_failed` or `research_state_changed`.

Durable jobs and command receipts live in `research_contexts` with worker leases, idempotency keys
and one active job per owner, goal and run. A recovery poller resumes due jobs. Cache leases
coordinate identical public contexts across users, while goal access stays owner-scoped. Reports are
fresh for `OPPORTUNITY_FRESHNESS_HOURS`, or `OPPORTUNITY_INCOMPLETE_HOURS` for categories with missing
fields or errors. Reusing a fresh report makes no request. The cache policy combines
`opportunity-single-call-v10` with the search client's policy, model and reasoning effort.
Reports with other policies remain readable but do not match the shared cache.
Reports record the search model and prompt version `opportunity-single-call-v3`.

Job metrics hold one stage, `research_search`: prompt, completion, total, cached and reasoning
tokens, model calls, searches and latency. Activities are fixed public stage IDs. Logs hold no
source, prompt or model text.

## API

All routes require a verified session and completed onboarding, and answer with no-store.

- `GET /api/v1/career/goals/{goal_id}/opportunity-research` returns the current job's category
  statuses, findings, sources and summary. Reading resumes due work. `research_id` reads one exact
  owner-linked version. `available` reports configured capability, not provider billing or access.
  `availability_issues` holds fixed codes: `research_disabled`, `reasoning_disabled` (AI is off) or
  `search_not_configured` (research key or model is missing).
  `employment_type` comes from the saved report. Pip's verified (`exact`) question findings are
  shown in the categories too, marked `found_via: pip`: pay answers fill `compensation`, and career
  progression answers that state a money figure fill `conversion_salary`. They are deduplicated,
  respect the 20-finding limit, add their pages to `sources` and clear the field from
  `missing_fields`; their evidence is served under the report's `research_id`.
- `POST /api/v1/career/goals/{goal_id}/opportunity-research` starts, reuses or refreshes research and
  returns 202. It needs a UUID `Idempotency-Key`, `expected_version` and
  `expected_selection_version`. Optional `refresh` refreshes every category, or only `category`.
- `GET .../opportunity-research/progress` and
  `GET .../opportunity-research/findings/{finding_id}/evidence` return compact progress and one
  finding's evidence.

Research starts automatically after a goal is saved when it is available. Otherwise the workspace
runs its interview research instead.

Both research tabs show saved finding values directly with their citations and uncertainty. Interview
preparation groups findings by `round_number`, with each round's stated `duration` and its
`wait` (`round_gap` findings), and sums up findings without a round in one cited
`overview` line. About the role shows the other four categories. The
brief-generation APIs (`/v2/role-research`, `/v2/interview-research`, `/role-summary`,
`/interview-prep`) remain available but the research tabs do not use them.

## Configuration

Only Career receives these settings through Compose. Unknown or removed `OPPORTUNITY_*` values are
ignored.

| Setting | Default | Meaning |
|---|---:|---|
| `OPPORTUNITY_ENABLED` | true | Enables this research |
| `OPPORTUNITY_FRESHNESS_HOURS` | 168 | Freshness of complete categories |
| `OPPORTUNITY_INCOMPLETE_HOURS` | 1 | Freshness of categories with missing fields or errors |

It also needs `AI_ENABLED`, MongoDB, an OpenAI key and a
search model (`gpt-6-luna` by default) with OpenAI's native web search. The SDK allows 15 seconds to connect and sets no read timeout. The worker renews its leases while research runs. `CAREER_RESEARCH_MAX_URLS_PER_SEARCH` applies
to other research only.

## Report shape

`OpportunityReport` (`schema_version` 2) holds the public identity, five `CategoryResult` values, a
`Summary` of finding references, skill levels and timestamps. Missing information stays in
`missing_fields` and never becomes an invented value. Specific opportunities use a stable
fingerprint of public details and hashed requirements. General targets use a null opportunity ID.
Pending, running and failed states are explicit, and a finished run is not always a successful one.

## Short interview round titles

`OpportunityView.round_titles` maps reported round numbers to display titles of 1–3 words. Saved round
names of at most three words need no model call. The current parser enforces this limit.
Reports saved earlier may hold longer names. Those enter one `interview_round_titles` request with
the public round names and numbers only. The result is cached in `research_contexts` rows of kind
`round_titles`, keyed by the names. One attempt is claimed across concurrent readers and has
no time limit. Failures and invalid titles show `Round N`.

## Verification

Run `python -m pytest` with synthetic providers, and set `MONGODB_TEST_URI` to a disposable MongoDB
for the durable tests. `tests/test_opportunity.py` runs the real search client against a mock
transport. It checks one request per category, refresh and retry counts, cache reuse,
public prompt fields and rejection of unsafe sources. To verify parsing and skill ratings
without storage, use synthetic provider lines with `parse_answer` and `rated_skills`.
No test calls a live provider.

| Area | Files |
|---|---|
| Prompt, message and parser | `app/ai/opportunity_contracts.py` |
| Search client | `app/clients/search_sources.py` |
| Graph, jobs and evidence | `app/workflows/opportunity/engine.py`, `store.py`, `domain.py`, `sources.py` |
| Report and API models | `app/schemas/opportunity.py`, `opportunity_api.py` |
| Routes and start | `app/api/v1/opportunity.py`, `app/workflows/career.py`, `app/main.py` |
