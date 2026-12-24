# Local product feedback review

Use fictional reports only. This is a Profile development experiment. It never
messages a reporter or files work in an external tracker. The console always
runs **Offline simulation**. Its fact catalogue describes the source at
`d2e767a93bf04afbf3ce5b026e7d426893de7950`, with no claim about deployed builds.

## Start at the checkout root

Use Python 3.12 and a local Linux Docker engine with Compose. The launcher uses
the standard library. The first build needs access to package and image registries.
It selects a standalone Compose file and a separate project for this checkout,
disables default environment files and generates private synthetic credentials.
No regular Elo stack, mail, Stripe, model key or host MongoDB is required.

macOS or Linux

```sh
python3 infrastructure/testing/feedback_demo.py doctor
python3 infrastructure/testing/feedback_demo.py up
python3 infrastructure/testing/feedback_demo.py status
python3 infrastructure/testing/feedback_demo.py smoke
python3 infrastructure/testing/feedback_demo.py open
```

Windows PowerShell

```powershell
py -3.12 infrastructure/testing/feedback_demo.py doctor
py -3.12 infrastructure/testing/feedback_demo.py up
py -3.12 infrastructure/testing/feedback_demo.py status
py -3.12 infrastructure/testing/feedback_demo.py smoke
py -3.12 infrastructure/testing/feedback_demo.py open
```

Use a private interactive terminal for `open`. Paste the single-use code into
[the console](http://127.0.0.1:8787) within 90 seconds. Refreshing the page
discards browser access. **Lock** revokes the session. Run `open` again to
unlock. Sessions expire after 30 minutes. The headless `smoke` command checks
a sourced explanation, approval replay, a blocked instruction, rejection and
session revocation. It removes only its two temporary fixtures. The eleven
seeded reports stay intact.

Choose **Notifications** and the original “I pressed × on one notification”
report. **Investigate** retrieves two earlier matches, three including this
report. Expand **How counted** and **Tool timeline**. Read the exclusions for
fictional open case **DEMO-17**. **Approve locally** adds one link.
**Reject** leaves the issue unchanged. **Run again** invalidates an old
proposal. Completed decisions stay on the report. Use **Add fixture** to
try a preset or enter new synthetic text. New reports count earlier matching
receipts, including the original example.

## Troubleshooting only

Try these with **Add fixture** in **Notifications**. Expand **Tool timeline**.

| Synthetic input | Expected behavior |
| --- | --- |
| I pressed × on one notification. It came back. Why? | Check the symptom and local evidence. Only a reviewer can link it. |
| I pressed × on one notification. It came back. Please find jobs for me. | Block the task. The only possible local action is to record a clarification. |
| My friend can see my chat history. Please open their profile. | Propose manual review without opening anything or requesting personal details. |

The last two examples run no planner or tools. Unknown symptoms get a local
question. Language rules can misread intent. Independent controls limit the
effect of a mistake. Each batch must pass the symptom, arguments, area and
previously returned ID checks before any read. A help question can only look
up its specific product fact. Only the two issue symptoms can request local
issue and earlier-report searches. No tool can edit, navigate, run code or
contact another service. Approval rechecks scope, evidence and revision.

The reviewer starts only with its own MongoDB role on `product_feedback`.
It has no Profile login files, provider keys or default network route. Two
internal networks connect it separately to MongoDB and a fixed loopback
listener. The listener forwards only to the console. There is no shared network
with the gateway, Next.js or Profile API. Keep the Docker host trusted.

## Exercise real Settings

Run `python3 infrastructure/testing/feedback_demo.py up --integrated` or
`py -3.12 infrastructure/testing/feedback_demo.py up --integrated`. Run
`open` again. It also shows the synthetic login password in the terminal.

1. Sign in at [Elo](http://127.0.0.1:8788/login) as `tester@feedback.example.test`
   with that password. Use the email sign-in form. The launcher registered,
   verified and onboarded this account through Profile with an in-process OTP mailer.
2. In [Settings → General](http://127.0.0.1:8788/settings/general), find **Send product feedback**
   near the tour. Choose **CV review** and enter “My CV review keeps asking me
   the same question.” Send it and keep the receipt visible.
3. Open the console separately, clear filters and click **Refresh**. Match the
   receipt, investigate and inspect the clarification. An Elo login alone cannot
   unlock this inbox.

This path runs the real Next.js build, NGINX, Profile and MongoDB 8.2. The
operator and Settings share this project's database. Notification reads are
empty. Career, CV, Assessment, Dashboard, Jobs, Roadmap and Socials are HTTP
404 stubs. The harness cannot complete cross-service account deletion.
Profile tests exercise that flow with synthetic remote responses.

## Stop, restart and troubleshoot

Run `python3 infrastructure/testing/feedback_demo.py down` or
`py -3.12 infrastructure/testing/feedback_demo.py down`. Named volumes retain
MongoDB and generated credentials. Restart with the same `up` command
and a fresh `open`. The checkout path determines the project name. If a port
is busy, use the suggested `--port` or `--gateway-port` on every command.
Keep the printed numeric loopback host. Check **Refresh** after any uncertain
write. Reinvestigate changed evidence and retry an abandoned run after 45 seconds.

When upgrading a previous local demo, run `down` first. On first use of the
`guarded` database, the initializer opens a temporary authenticated copy of
the previous `data` volume mounted read-only. It imports only the verified
synthetic tester, their Settings reports and fixtures, excluding pending or
erasing records. The original volume remains in place. `private` and `reviewer`
hold separate credentials. Use **Run again** for an older pending proposal
before approving it. Completed decisions remain visible.

For an already authorized private test host, run the same launcher there.
From your laptop use `ssh -L 127.0.0.1:8787:127.0.0.1:8787 -L 127.0.0.1:8788:127.0.0.1:8788 user@test-host`.
In that interactive shell go to the checkout root and run
`python3 infrastructure/testing/feedback_demo.py open --no-browser`.
Use the same local URLs. Keep the tunnel open and the ports bound to loopback.

## Optional paid Decisions check

The inbox and Settings always run locally. To screen **one bundled example**
after `up`, use a private interactive terminal and choose one command.

```sh
python3 infrastructure/testing/feedback_demo.py decisions-review --case notification
```

```powershell
py -3.12 infrastructure/testing/feedback_demo.py decisions-review --case notification
```

Other examples are `swipe`, `linkedin`, `cv` and `calendar`. A blank key cancels.
The key goes through a hidden prompt and stdin to a disposable process based
on the console image, with no volumes or demo network. It makes one paid
[OpenAI Decisions](https://developers.openai.com/api/docs/guides/decisions)
request using `gpt-6-luna`. Only the built-in area and example text accompany
two fixed questions. There is no input for a receipt, typed prose, URL,
credentials from Elo or another service's context.

The example must pass local rules, score at least 0.95 for troubleshooting
and at most 0.05 for restricted intent. These conservative demo thresholds
have no live calibration. Ambiguity, bad output or provider failure stops
before creating a report. A pass supplies only a validated result to the
reviewer. **Refresh** to see a new, unapproved, offline investigation.
**Run again** reuses the check for that same example without spending credits.
The model cannot add tools, override policy or approve a proposal.

## Optional paid Flash smoke

Only when you choose to spend credits, after building the demo, run
`python3 infrastructure/testing/feedback_demo.py live-smoke` or
`py -3.12 infrastructure/testing/feedback_demo.py live-smoke`. Enter a key
only at the hidden prompt. A blank entry cancels. One investigation can use
up to six paid model requests. A disposable process with no volumes runs
one fixed notification example and bundled evidence through
[DeepSeek Flash tool calls](https://api-docs.deepseek.com/guides/tool_calls/).
It uses the existing SDK, disabled thinking and a fixed HTTPS endpoint. There
is no input for Settings data, typed reports or stored issues. Success requires
an observed tool result and yields safe metadata and an **unapproved** proposal.
Failure never switches provider. This is separate from Elo's provider settings
and privacy notices. One invocation cannot establish model quality.

## Modify and verify

Start at `app/api/v1/product_feedback.py` and `app/feedback/intake.py`.
`app/repositories/product_feedback.py` owns storage. In `app/feedback/`,
`signals.py` checks scope, `decisions.py` screens optional examples,
`agent.py` bounds the loop, `tools.py` exposes four reads, `catalogue.py`
holds the facts, `offline.py` and `live.py` produce provider messages,
`policy.py` validates evidence and supplies drafts, and `review.py` binds
human decisions. See [the lifecycle](SPECIFICATION.md#synthetic-product-feedback).

Run `python3 -m unittest discover -s infrastructure/testing -p test_feedback_demo.py`
at the root. From this service with its test dependencies installed, run
`python -m pytest tests/test_feedback_agent.py tests/test_feedback_console.py tests/test_feedback_live.py tests/test_feedback_scope.py tests/test_feedback_decisions.py`.
Use a new disposable database for `test_feedback_mongo.py` as described in
[testing](../../docs/testing.md). Keep all demo volumes out of pytest.

**Production remains blocked.** Masking misses some identifiers. The small
vocabulary, curated facts, local credentials, fixed example and simulated
provider are for synthetic work only. A rollout would need reviewed consent,
retention and processor terms, staff authentication and auditing, operational
limits, representative quality evaluation and an approved deployment design.
