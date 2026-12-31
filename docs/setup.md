# Run elo locally

For a separate public server, see [first production deployment](production.md), including [complimentary Premium trials](production.md#complimentary-premium-trials).

Use Docker Desktop, Node.js 24 and Python 3.12. The active local stack contains
NGINX, the Next.js frontend, Profile, CV, Career, Assessment, Roadmap, Jobs,
Socials, Notification, the stateless Dashboard API and MongoDB. Review remains a
scaffold. See the [API overview](api/README.md) and individual service
READMEs for feature details.

## Renamed installations

The application and its defaults are now named **elo**. Python services depend on
`packages/elo-shared` (`elo_shared` imports), the frontend workspace is
`@elo/frontend`, and Compose uses project `elo-profile`. The fresh-stack MongoDB
administrator is `elo_admin`; databases are `elo_profile`, `elo_ingestion`,
`elo_career`, `elo_assessment`, `elo_roadmap`, `elo_jobs`, `elo_socials` and
`elo_notification`, with correspondingly named service users (`elo_cv` for ingestion).

A rebuild does not rename or migrate an existing Docker project, database, user,
volume or saved record. Existing volumes remain intact, while the new project
creates separate volumes. If you need existing data, finish or cancel pending
operations and stop the previous stack first. Back up each service database and
any legacy private CV uploads volume outside this repository. Have the new stack
initialize its scoped users, then restore domain collections into the matching
new databases, preserving document IDs, indexes, original files, service passwords
and `OTP_HASH_SECRET`. Do not restore old database users or replace the new admin
credentials. Verify ownership, saved CVs, goals and plans before retiring
any old volume. This rename does not perform that migration automatically.

Sign out before switching deployments and sign in again afterward: browser
storage keys and cross-tab events now use the `elo` prefix. Persisted IDs remain
unchanged on disk; newly created deterministic IDs use the new namespace. Do not
resume an in-flight pre-rename mutation against a migrated deployment.

Agents may maintain the public `infrastructure/docker/.env.example` template; private environment files remain untouched. Update any privately configured
old database/URI, SMTP sender label, test project variable or file path yourself.
Keep the actual Jira workspace URL unchanged; renaming the product does not move
an external Atlassian workspace.

## Career stored-shape upgrade

Career no longer reads records saved in older shapes. Existing installations run a
one-off upgrade once, right after deploying this Career image and before users
continue. It drops the retired `(user_id, create_key)` goal index (until then, saving
a second goal can fail where that index exists) and removes the unused `create_key`
and review `baseline` fields. It also removes stored Discovery introductions, folds
old `broad_exploration`/`industry` answers into current fields, and makes each
account's latest earlier Discovery chat active. Finally it clears version 1
Opportunity reports so the next request researches again, flags reports whose
overall summary failed, completes unfinished three-category research jobs, and
removes links to unverified question research. Historical target documents are kept.

```sh
source infrastructure/docker/dev-shell.sh
dc exec career-service python -m app.workers.upgrade_stored_shapes          # dry run: counts per step
dc exec career-service python -m app.workers.upgrade_stored_shapes --apply  # rewrite
```

The upgrade is idempotent; a second `--apply` reports zero records. Back up
`elo_career` first if the data matters.

## Configure and start

From the repository root, copy the environment example if you do not already have
`infrastructure/docker/.env`. Do not overwrite an existing file:

```sh
cp -n infrastructure/docker/.env.example infrastructure/docker/.env
```

The example uses email/password sign-in and sends OTPs to real inboxes through
Gmail SMTP. Fill in these values before starting:

| Variable | What to enter |
|---|---|
| `SMTP_USERNAME`, `SMTP_FROM` | Your Gmail sender address (use the same address for both). |
| `SMTP_PASSWORD` | That sender's Google App Password, without spaces. |
| `OTP_HASH_SECRET` | Generate once with `openssl rand -hex 32`. |
| `MONGO_ROOT_PASSWORD`, `PROFILE_DB_PASSWORD`, `CV_DB_PASSWORD`, `CAREER_DB_PASSWORD` | Generate each separately with `openssl rand -hex 24`. Preserve existing values when reusing your database. |

Keep the supplied `APP_ENV=development`, `AUTH_MODE=email`, SMTP host, port and
security values. Leave the Google OAuth settings blank.
Each teammate keeps their own ignored `.env` and credentials.

MongoDB data survives rebuilds in its volume. Changing an environment password
does not update database users already stored in that volume. Only the gateway
exposes a loopback port; the API and MongoDB stay private.

## Local email/password sign-in and real Gmail delivery

Registration and password reset need 8–128-character passwords with at least one capital letter and one special character.
Only the app's outgoing sender mailbox needs SMTP configuration. A newly created
email address used to register as a user needs no SMTP setup; it just receives the
verification code. If you created a new Gmail mailbox for the app to send from,
complete the sender setup below before registration emails can be delivered.

Sign-in includes **Forgot password?**. Enter the account email, then the emailed
six-digit reset code and a new password. Codes expire in ten minutes. Resetting
preserves saved data and signs out existing sessions. The email address is required.

If email sending fails, verify your private `infrastructure/docker/.env` yourself:
Gmail requires the full sender address as `SMTP_USERNAME`, the same `SMTP_FROM`,
and a valid Google App Password as `SMTP_PASSWORD` (spaces are stripped for `smtp.gmail.com`). The literal username `elo`
is not a Gmail login. Restart/recreate Profile after changing settings, or run
`python -m app.core.mail --check` inside `profile-service` to test TLS and SMTP login without sending mail.
Failures return a safe retry message to users and log the exception class, host, port and SMTP status code in `profile-service` logs without credentials or OTP codes. Form details remain available for retry.

Google sign-in is optional in `email` and `google` modes. It appears when
`GOOGLE_CLIENT_ID` is set in the private `.env` (rebuild the frontend and recreate
`profile-service` after changing it). Otherwise users register with their email
address and a elo password, then verify the email with an OTP.

LinkedIn sign-in is optional in `email` and `google` modes. Create a LinkedIn
developer app with the **Sign In with LinkedIn using OpenID Connect** product,
register the redirect URL `http://127.0.0.1:8080/linkedin-oauth.html`, then set
`LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` and
`LINKEDIN_REDIRECT_URI=http://127.0.0.1:8080/linkedin-oauth.html` together in the
private `.env` and recreate `profile-service`. Plain HTTP is accepted only with
`APP_ENV=development` on `127.0.0.1` or `localhost`. In development, `127.0.0.1` and `localhost` both work when your LinkedIn app
registers both redirect URLs. Any other origin must match `LINKEDIN_REDIRECT_URI` exactly;
otherwise the button says which origin to use. Google and LinkedIn sign-ups
use only the verified email and name: new accounts confirm an editable display
name, then continue with the usual onboarding.

To use real accounts locally, edit the ignored `infrastructure/docker/.env`:

```dotenv
APP_ENV=development
AUTH_MODE=email
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURITY=starttls
SMTP_USERNAME=YOUR_SENDER@gmail.com
SMTP_PASSWORD=YOUR_GOOGLE_APP_PASSWORD
SMTP_FROM=YOUR_SENDER@gmail.com
```

Keep your existing MongoDB passwords and `OTP_HASH_SECRET`. Fill in the values
above before rebuilding. `SMTP_FROM` should match the sender mailbox. Use the
Google App Password without its display spaces, not your normal Gmail password.
Keep credentials in this ignored file; do not paste them in chat or commit them.
Each developer supplies their own credentials.

1. Enable 2-Step Verification on the sender's Google account, then generate a
   [Google App Password](https://myaccount.google.com/apppasswords). If the option
   is unavailable, check Google's account/organisation restrictions or use
   another authenticated SMTP provider. No OAuth project, client ID, client
   secret or Gmail API is required to send these verification emails.
2. Rebuild after saving your environment settings:

   ```sh
   docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up --build -d
   docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml restart gateway
   ```

Open `http://localhost:8080/register`. Enter any valid email address and a elo password.
Gmail is only the outgoing mail provider; recipients can use other providers.
The OTP goes to that registered address, not necessarily `SMTP_USERNAME`. Check
that inbox (and spam folder), verify the code, and complete initial setup. Sign in
later with the same email and elo password; no Google account popup appears.
There is no development account chooser in email mode. Switching from local-test
or Google mode invalidates sessions from that mode; existing provider-specific
records are preserved and are not automatically merged by email. An account
created through Google does not automatically acquire a password.

Profile sends account email directly through Gmail SMTP and requires authentication
and encryption in development. Full-stack browser tests send OTPs to aliases of a
[dedicated Gmail test inbox](testing.md#real-mongodb-and-full-stack-checks).

References: [App Password requirements](https://support.google.com/mail/answer/185833),
[Gmail SMTP transport](https://developers.google.com/workspace/gmail/imap/imap-smtp).

## Production email/password

Set `APP_ENV=production`, keep `AUTH_MODE=email`, and configure:

| Variable | What to supply |
|---|---|
| `AUTH_MODE` | `email` for email/password sign-in. |
| `SMTP_HOST`, `SMTP_PORT` | Your mail provider's SMTP hostname and port. |
| `SMTP_SECURITY` | `starttls` (commonly port 587) or `ssl` (commonly 465). |
| `SMTP_USERNAME`, `SMTP_PASSWORD` | Provider-issued SMTP credentials, server-side only. |
| `SMTP_FROM` | A sender address authorised by your provider. |
| `OTP_HASH_SECRET` | A random server-only key of at least 32 characters. |

Use the SMTP settings from your chosen provider; no particular paid provider or
API key is required by the code. A real mailbox delivery test needs those settings.
Production rejects plaintext/development SMTP and incomplete configuration.

Sessions last 24 hours. Credentials use HttpOnly, SameSite=Strict cookies, Secure
in production; only a public tab marker survives reload in sessionStorage after
server validation. Deploy the frontend, Profile and gateway together for the cookie
transport upgrade, reload NGINX, and sign in again. No database migration is needed.
Sign-out/account changes clear other tabs, which require explicit sign-in. Deploy behind HTTPS; the local Compose file is a development deployment,
not a complete public production hosting configuration. School lookups still need
no API key or download.

## Stripe Premium billing

Use the original Stripe account and mode for cleanup of interrupted customer
creation. Profile needs permission to search, retrieve and delete customers.
It defers cleanup while billing is disabled. [Stripe customer search](https://docs.stripe.com/api/customers/search)
can lag behind writes. Profile checks again for a day when the original
creation response is missing. Investigate repeated `Billing cleanup deferred`
warnings before changing billing credentials or enabling checkout. Keep
customer identifiers and credentials out of support logs.

Use a Stripe sandbox and a separate elo database to try the full flow. Leave
all `STRIPE_*` values blank to run elo with billing disabled.

`STRIPE_PAYMENTS_ENABLED` is on by default in development and off with
`compose.production.yaml`. While it is off, the upgrade dialog links to the
waitlist form, buying week tokens shows "Coming soon", and each click is stored in the
`elo_profile.purchase_interest` collection (`account_id`, `kind`, `quantity`,
`created_at`). To accept payments in production, set it to `true`.

If Profile logs `Set all four Stripe billing variables to enable Premium subscriptions`,
Profile cannot start and the account screens show "elo is temporarily unavailable."
Complete the four settings below or clear all four for local development without
billing. For the development stack, recreate Profile from its existing image.

```sh
source infrastructure/docker/dev-shell.sh
dc up -d --no-build --no-deps --force-recreate profile-service
dc restart gateway
curl -fsS --retry 10 --retry-delay 1 --retry-all-errors http://127.0.0.1:8080/api/v1/profile/auth-config
```

Use your configured gateway port in the last command.

1. In Stripe, create an elo Premium product with a positive, fixed recurring
   Price of SGD 7.99 monthly. Enable card payments for Checkout. To sell extra
   roadmap weeks to Free accounts, also create a product with a one-time Price
   of SGD 1.99 for one extra roadmap week. When changing the amount, create
   a new one-time Price and update `STRIPE_WEEK_PRICE_ID`. Changing the default
   Price in Stripe alone leaves Elo using its previously configured ID.
2. Enable the Stripe customer portal. Allow payment method updates, invoice
   history and cancellation. Keep subscription and quantity changes disabled
   for the single Premium plan. [Configure the Stripe customer portal](https://docs.stripe.com/customer-management/configure-portal)
3. For local development, run the Stripe CLI in the same sandbox and keep it
   listening while you test. [Install the Stripe CLI](https://docs.stripe.com/stripe-cli)

   ```sh
   stripe listen \
     --events checkout.session.completed,checkout.session.async_payment_succeeded,customer.subscription.created,customer.subscription.updated,customer.subscription.deleted,customer.subscription.paused,customer.subscription.resumed,invoice.paid,invoice.payment_failed \
     --forward-to http://127.0.0.1:8080/api/v1/profile/billing/webhook
   ```

4. Set these values in your private `infrastructure/docker/.env`.

   | Variable | Value |
   |---|---|
   | `STRIPE_SECRET_KEY` | API secret key from the same sandbox as the Price. |
   | `STRIPE_WEBHOOK_SECRET` | Signing secret printed by `stripe listen`. |
   | `STRIPE_PREMIUM_PRICE_ID` | Recurring Price ID beginning with `price_`. |
   | `STRIPE_APP_ORIGIN` | The exact browser origin, such as `http://127.0.0.1:8080`. Use the configured gateway port. |
   | `STRIPE_WEEK_PRICE_ID` | Optional. One-time Price ID for an extra roadmap week. Leave blank to disable week purchases. |

5. Build and recreate Profile, Roadmap, and the frontend. Restart the gateway to
   load the billing routes. For the development override, run the commands below.

   ```sh
   source infrastructure/docker/dev-shell.sh
   dc up -d --build profile-service roadmap-service frontend
   dc restart gateway
   ```

6. Sign in to a Free account and open **My profile**, then **Plan and billing**.
   Select **Buy a week** and check the price and quantity in Stripe Checkout.
   Complete payment with test card `4242 4242 4242 4242`, any future expiration
   date, and any three-digit CVC. Confirm that **Plan usage** shows the bought
   tokens. Plan an eligible non-starter window that starts on or after the
   Free access end. Check that the balance drops by one and that the access
   end moves seven days forward from today's Singapore date or the previous
   access end, whichever is later.
7. Use the same test card to subscribe to **Premium** and confirm that the plan
   changes. Open **Manage billing**, cancel the subscription, and verify that
   Free access returns when cancellation takes effect. [Stripe test payment methods](https://docs.stripe.com/testing)

To match elo on Stripe's hosted pages, set **Settings → Branding** in the sandbox
and again in live mode: brand colour `#111827`, accent colour `#116149`, the elo
icon and logo, and a product image for the Premium product.

For production, use the live API key, live Prices and public HTTPS
origin. In Stripe Workbench create a snapshot webhook for events from your
account. Subscribe to the same events as the CLI command and use the public
`/api/v1/profile/billing/webhook` endpoint. Set `STRIPE_WEBHOOK_SECRET` to that
endpoint's signing secret. Configure the live customer portal separately.
[Register a Stripe webhook endpoint](https://docs.stripe.com/webhooks#register-webhook-endpoint)

Profile sends purchasers' verified email addresses to Stripe for Checkout and
billing. Stripe hosts the payment form and stores payment details. Use Stripe
to manage refunds and end the subscription when access should end.

## Career goal and CV confirmation

Career supports temporary text/URL/PDF/DOCX/TXT previews without model calls or persisted raw sources. Explicit JD extraction and conversational discovery use the configured model and separate public-research provider and save structured canonical goals/research. The current goal and chat appear at `/career-goal`; successful goal saves are automatic, while a new JD preserves the old goal until validated replacement. Provider failures retain saved progress. See the [Career service](../services/career-service/README.md).

Before using that goal for target-relevant CV clarification, review the saved goal and explicitly confirm its current revision for CV review. Career stores acknowledgement of the exact goal ID/version/selection, not a second target record. Editing or replacing the goal requires confirmation again. Previously saved CV answers remain source-bound. Old reviewed-target snapshots are retained historical data rather than another active selection screen.

Career accesses CV only through its owner-authenticated API. The internal projection preserves original source identities and uncertainty, with a separate 512 KiB intake limit. Oversized data produces an actionable error without truncation; CV review itself remains available. This is not skill mastery or an assessment computation. Private preview buffers use bounded tmpfs; canonical goals/research use the scoped Career database.

## Saved CV upload and review

Open `/cv` after signing in and completing initial setup. CV records are stored
in `elo_ingestion`; manual capability declarations stay with the existing
Profile account. The newest ready upload becomes active on its first successful
extraction if the selection revision still matches. You can choose another ready
CV explicitly. Reprocessing a file preserves that choice.

CV uploads accept files up to 2 MiB. The gateway allows 3 MiB for the multipart request. PDF/DOCX parsing is bounded; OCR is not included.
New originals stay in the private `cv_originals` collection until the owner deletes
the CV or account. Older originals with an expiry keep that deadline. Expiry
preserves the structured extraction and bounded evidence.

Installations that used the retired `cv_uploads` volume do not copy its files into
MongoDB. An upload still queued or processing at the upgrade fails, and the user
uploads the file again. Remove the old volume once you no longer need it.

Configure the model and key using [OpenRouter setup](#career-model-and-search-configuration) to enable structured extraction, text routing and clarification-answer interpretation. The public template configures `CV_LLM_BASE_URL` for OpenRouter and `CV_LLM_MODEL` from the shared model setting. `CV_LLM_RESPONSE_MODE=json_schema` requests schema-constrained extraction and repair; selected providers/models must support it. A durable LangGraph validates output and allows one repair before reporting failure. Chat and clarification interpretation retain JSON-object output. The server validates schema, string lengths, dates and cited evidence before publication; constrained decoding does not guarantee semantic correctness. See the [CV harness](../services/cv-service/SPEC.md#extraction-runtime-harness). Missing model configuration is a processing error, never a synthetic successful extraction. Automated tests do not call providers.

### CV extraction configuration troubleshooting

CV upload shows progress, then displays classified results when `ready`.
Review CV explicitly starts guided questions; they are optional for displaying
extracted information.

For OpenRouter, use `https://openrouter.ai/api/v1` for all four model endpoints
and select your model or preset, for example `@preset/your-preset-slug`.
Each service uses its non-empty
`*_LLM_API_KEY` first, otherwise `OPENROUTER_API_KEY` for the exact OpenRouter
HTTPS host. Clear obsolete service-specific keys when using the shared key.
Compose supplies this fallback, and direct processes use the same host-restricted
fallback in the shared model adapter. Compose expands `${OPENROUTER_MODEL}`;
direct service processes need each resolved `*_LLM_MODEL` value. See the full
[OpenRouter configuration](#career-model-and-search-configuration).

`not_configured` is reported before a provider request. The service process needs
`CV_LLM_MODEL` and a usable key; it does not load `.env` files automatically.
`GET /api/v1/cv/policy` reports `extraction_configured` without returning a
credential. This confirms settings are present, not provider access or schema
compatibility.

For a managed cloud environment, bind the model key securely and allow its
selected provider host. A secret restricted to another host needs its allowed destination changed to
the selected API host in environment settings. Changing only
`CV_LLM_BASE_URL` does not update a secret's destination restriction. Apply the
settings and restart the service; extraction, routing and interpretation read
configuration at startup. For Compose, recreate the service as shown below.

Cloud model requests use the process's proxy and CA settings with TLS
verification enabled. Diagnose `connection_error` separately from absent
configuration, provider credential rejections and schema/evidence failures.
After resolving
the cause, retry the saved upload and poll its operation until `ready`;
HTTP 202 means saved for processing, not extracted.

After changing private configuration, recreate the CV container with
`docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up -d --build --no-deps --force-recreate cv-service`
from the repository root with the supporting stack already running.

CV obtains the current canonical goal projection through Career using the same owner session, after explicit confirmation of its exact goal/version/selection revision. Compose supplies `CAREER_SERVICE_URL=http://career-service:8000`; set it
explicitly for direct service runs. On the CV screen, start a guided chat review, answer naturally or skip; detailed evidence and direct review controls remain in the summary. The raw answer is saved before interpretation.
Supported changes appear against the relevant source, including personal/team
attribution, assistance, explicit skill details and optional partial dates. A failed
interpretation leaves the answer available for retry; a saved answer alone does
not mean the uncertainty is resolved. Reload restores answers and skips. Changing or replacing the confirmed goal updates relevance without deleting those source facts or repeating resolved
questions. No confirmed current goal defers preparation; an unavailable service shows a retry.
Reprocessing or explicitly comparing a replacement can require a source-by-source
review before applying a candidate. Manual capability links report changed or
removed sources and can be explicitly relinked or detached without losing the
declaration. The target-bound analysis input checks current revisions and requires
the future consumer to revalidate them. Assessment admission, gap analysis,
saved-result staleness and roadmap generation remain unimplemented. See the
[CV specification](../services/cv-service/SPEC.md).

## Stop without deleting data

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml down
```

### MongoDB image compatibility

The stack and CI use `mongo:8.2`. MongoDB 8.3 refuses startup on some Docker Desktop hosts with Linux kernels 6.19 and newer (SERVER-121912). Existing installations that still have an 8.2 data volume can reuse that volume and their stored credentials.

For a volume already upgraded to 8.3, verify MongoDB’s downgrade requirements or restore a verified, 8.2-compatible backup from before the upgrade to a separate volume before running 8.2. Keep backups outside Git. [MongoDB downgrade procedure](https://www.mongodb.com/docs/manual/release-notes/8.3-downgrade/)

MongoDB 8.2 reached vendor end of life on 31 July 2026. A future version change should verify host-kernel compatibility and the data upgrade path before deployment. [MongoDB lifecycle](https://www.mongodb.com/legal/support-policy/lifecycles)
See [testing](testing.md) for automated checks and disposable test stacks.

## Career model and search configuration

Career uses one OpenAI-compatible model for extraction, discovery, research planning,
chat, summaries and edits. Model inference and public search are configured independently.
Apply the following settings yourself in the existing private `infrastructure/docker/.env`,
preserving other settings and credentials. Agents do not read or edit that file.

The public template selects OpenRouter through the OpenAI-compatible API for Career, CV, Assessment and Roadmap. Their shared key remains server-side. Career's public search calls OpenAI's native web search directly. Set `CAREER_RESEARCH_API_KEY` to an OpenAI key when using OpenRouter for Career inference.

For a new installation, copy the public template as described above and privately fill `OPENROUTER_API_KEY`. For an existing installation, edit the existing private `infrastructure/docker/.env` yourself rather than copying over its database passwords or other settings. Set the following entries, replacing existing entries of the same names instead of adding duplicates:

```dotenv
OPENROUTER_API_KEY=
OPENROUTER_MODEL=openai/gpt-4o-mini
AI_ENABLED=true
CAREER_LLM_BASE_URL=https://openrouter.ai/api/v1
CAREER_LLM_MODEL=${OPENROUTER_MODEL}
CAREER_LLM_RESPONSE_MODE=json_schema_strict
CAREER_LLM_REASONING_EFFORT=low
CV_LLM_BASE_URL=https://openrouter.ai/api/v1
CV_LLM_MODEL=${OPENROUTER_MODEL}
CV_LLM_RESPONSE_MODE=json_schema
CV_LLM_ALLOW_HTTP=false
ASSESSMENT_LLM_BASE_URL=https://openrouter.ai/api/v1
ASSESSMENT_LLM_MODEL=${OPENROUTER_MODEL}
ASSESSMENT_LLM_ALLOW_HTTP=false
ROADMAP_LLM_BASE_URL=https://openrouter.ai/api/v1
ROADMAP_LLM_MODEL=${OPENROUTER_MODEL}
ROADMAP_LLM_ALLOW_HTTP=false
```

Enter your OpenRouter key only in the private file. With `AI_ENABLED=true`, Career requires a configured model key to start; until you add the key, set `AI_ENABLED=false` if you need to start Career without model inference. Clear any existing `CAREER_LLM_API_KEY`, `CV_LLM_API_KEY`, `ASSESSMENT_LLM_API_KEY`, and `ROADMAP_LLM_API_KEY` values when you want the shared key: a non-empty service-specific key takes precedence and would otherwise be sent to OpenRouter. Shared-key fallback is restricted to HTTPS `openrouter.ai` on the default port or port 443; it is never sent to another endpoint. A service can still use its own key with another configured provider. Direct Python processes use their individual model/base settings; the `OPENROUTER_MODEL` interpolation shown above is provided by Compose, not by Python environment readers.

The sample model is a starting point, not a guarantee of output quality or availability. To switch models from the OpenRouter dashboard, create an [OpenRouter preset](https://openrouter.ai/blog/tutorials/presets/) and set `OPENROUTER_MODEL=@preset/your-preset-slug` in the private file, then recreate the services once. Subsequent changes to that preset can select a different model without changing the application configuration. If you instead use a fixed model ID, change the setting and recreate the services to switch. Service-specific model values can override the shared selection. Request-level settings may override corresponding preset options. Select models/providers that support the JSON response modes used by the services; `CV_LLM_RESPONSE_MODE=json_object` is an explicit compatibility opt-out when schema decoding is unavailable. Domain validation and bounded retries still apply. Live model quality is not established by synthetic tests.


Configure [OpenRouter BYOK routing](https://openrouter.ai/docs/guides/overview/auth/byok) in your OpenRouter account if you want to use your own provider keys. OpenRouter can otherwise fall back to shared capacity and charge credits, depending on account and provider routing settings. Restrict other providers as needed if you intend to use only your own keys.

### Call OpenAI directly for inference

To use GPT-6 Luna directly, replace the model, base URL, and key values below
in your private `infrastructure/docker/.env`. Use the OpenAI key in each
service-specific key entry. Luna's lowest effort is `none`. Roadmap outline
and week generation use `low`, one step higher.

```dotenv
AI_ENABLED=true
CAREER_LLM_BASE_URL=https://api.openai.com/v1
CAREER_LLM_MODEL=gpt-6-luna
CAREER_LLM_API_KEY=YOUR_OPENAI_API_KEY
CAREER_LLM_REASONING_EFFORT=none
CAREER_LLM_RESPONSE_MODE=json_schema_strict
CAREER_RESEARCH_MODEL=gpt-6-luna
CAREER_RESEARCH_API_KEY=
CAREER_RESEARCH_REASONING_EFFORT=none

CV_LLM_BASE_URL=https://api.openai.com/v1
CV_LLM_MODEL=gpt-6-luna
CV_LLM_API_KEY=YOUR_OPENAI_API_KEY
CV_LLM_REASONING_EFFORT=none
CV_LLM_RESPONSE_MODE=json_schema

ASSESSMENT_LLM_BASE_URL=https://api.openai.com/v1
ASSESSMENT_LLM_MODEL=gpt-6-luna
ASSESSMENT_LLM_API_KEY=YOUR_OPENAI_API_KEY
ASSESSMENT_LLM_REASONING_EFFORT=none

ROADMAP_LLM_BASE_URL=https://api.openai.com/v1
ROADMAP_LLM_MODEL=gpt-6-luna
ROADMAP_LLM_API_KEY=YOUR_OPENAI_API_KEY
ROADMAP_LLM_REASONING_EFFORT=none
ROADMAP_GENERATION_REASONING_EFFORT=low
```

A blank `CAREER_RESEARCH_API_KEY` uses Career's direct OpenAI key. If you
switch Career inference to OpenRouter, set `CAREER_RESEARCH_API_KEY` to an
OpenAI key so web search continues to work.

After updating private settings, build and recreate the four services using your normal Compose files, then restart the gateway. A container restart alone does not apply new environment values. Shared-package changes require rebuilding the images. With the supporting stack already running, use these commands from the repository root (add the development override if you normally use it):

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up --build -d --no-deps career-service cv-service assessment-service roadmap-service
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml restart gateway
```

Existing deployments retain their configured providers until their private settings are updated; without the public template, Compose falls back to OpenRouter (`https://openrouter.ai/api/v1`, `openai/gpt-4o-mini`) and requires `OPENROUTER_API_KEY` or a service key.

Keep `AI_ENABLED=true` for Career inference and configure public search independently. SDK retries are disabled. Agent runs and model calls have no time limit (only connection timeouts), and each model or search loop runs at most two rounds.

Career, CV, Assessment and Roadmap use the provider's output limits. Elo has no daily model call or token cap for individual accounts or the deployment. Round limits, response sizes and provider quotas still apply.

Career public research has a separate budget of 25 provider requests and 20,000 search tokens per run. Each provider request counts against the budget. The service reserves search tokens before dispatch. It uses OpenAI's reported usage to settle each reservation. A request without verifiable usage keeps its reservation. Native search providers can include context beyond Elo's input estimate. When reported usage exceeds the reservation, Elo keeps that response and blocks further searches in the run. Later research starts with a fresh budget. `CAREER_RESEARCH_MAX_URLS_PER_SEARCH` can lower the default source count.

Career uses the OpenAI Python SDK for Chat Completions over HTTPS. Every stage defaults
to strict JSON Schema, generated from the existing Pydantic output models. Backend
validation checks evidence, provenance, and allowed references. When switching
providers, set the base URL, model, response mode, and supported reasoning effort.
Models without schema support can use `json_object` with backend validation and repair.
Career Discovery requires `json_schema_strict` and reports `unsupported_structured_output`
otherwise. The workflow controls retries and cooldowns.
No model credentials reach the frontend.

JD input allows 8,000 characters. With `AI_CONTEXT_TOKENS` blank, the provider enforces its own context window. If you set the variable, Career estimates the input size, including the instructions, schema and repair feedback, and leaves a safety margin. It rejects JD input that does not fit.

The gateway permits 3600 seconds of upstream inactivity for model-backed routes.
For model work, prefer `Prefer: respond-async` and operation polling (as the application
UI does), especially when requests queue. Preview/import timeouts remain unchanged.
Recreate Career to apply environment changes; reload/restart the gateway to apply its
updated mounted NGINX config. Do not recreate databases or delete volumes.

Profile, Dashboard and Review do not currently call an LLM. Rebuild/recreate
`career-service`, `cv-service`, `assessment-service` and `roadmap-service` after
changing model settings. The `*_LLM_ALLOW_HTTP` flags exist only for synthetic
fixture providers in disposable development stacks; they require `APP_ENV=development`
and must not be used as a production shortcut.

Career sends each public search directly to OpenAI's Responses API
(`https://api.openai.com/v1/responses`) with OpenAI's native `web_search` tool,
using `gpt-6-luna` by default. Requests set `store: false`. `CAREER_RESEARCH_MODEL`
takes an OpenAI model ID without a provider prefix. If an existing private
`infrastructure/docker/.env` still has `CAREER_RESEARCH_MODEL=openai/gpt-6-luna`,
change it to `gpt-6-luna` or clear it before recreating Career; prefixed IDs
prevent Career from starting.

Set `CAREER_RESEARCH_API_KEY` to an OpenAI API key. When it is blank, Career
uses `CAREER_LLM_API_KEY` if `CAREER_LLM_BASE_URL` is `https://api.openai.com/v1`.
Set `CAREER_RESEARCH_REASONING_EFFORT` to control search reasoning. The default is `none`.

A search request makes at most two server-side tool calls and has no time
limit. Each source comes from a `url_citation` annotation. Its evidence is
the model's cited answer line, labelled as model wording. Discovery reports
employer coverage from verified source metadata. Employer names are unknown
when the search response omits that metadata.

Saved-goal question queries stay within 128 characters and keep their public context.
Response size, source counts, URL validation, retries
and citation checks remain bounded. Search results are untrusted. No raw JD, private
CV or chat message is sent to search.

The old `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`, `AI_RESPONSE_MODE`,
`AI_TOKEN_PARAMETER` and `GEMINI_*` settings remain unused. Assessment, Roadmap and CV retain their independent model settings.

Saved-goal follow-up questions may research automatically when public information is
missing or needs current verification. The router extracts a concise public search
subject, combined with the saved employer/role/location. Empty/irrelevant results or
a model `not_found` answer allow up to three distinct searches in the same turn,
stopping after a supported answer. Cited exact passages append to the existing
owner/version-linked `question_research` JSON; unrelated pages and generated answers
are not saved as evidence. Empty results after this bounded search remain unknown.
Retries of invalid answer formatting reuse the retrieved evidence. Unrelated tasks,
ambiguous questions and goal edits never trigger this automatic search path.

A `provider_configuration` response previously hid Google's numeric error/status/details.
The adapter now returns safe `provider_error` metadata (provider, HTTP status, known
machine code and rejected field names) without provider prose or submitted content.
`API_KEY_INVALID` maps to `provider_auth`, `NOT_FOUND` to `model_unavailable`,
project preconditions to `provider_access`, and known rejected schema/parameter names
to `provider_schema` / `provider_parameter`. An unknown rejection remains
`provider_configuration`; inspect its safe metadata rather than assuming a token limit.
No schema-free fallback or provider change is attempted.

The public [Docker example](../infrastructure/docker/.env.example) contains only
active stack inputs, including email/auth, database passwords, Career model/research
credentials and limits, and CV model/upload/usage settings.
Preserve existing database passwords and private keys; do not overwrite a working
private configuration with blank template values. The template lists supported optional tuning defaults; fixed internal wiring remains in Compose.

Keep `AI_ENABLED=false` if you only need current previews. No credentials are
needed for automated AI tests. Only Career receives the key; never prefix it
`NEXT_PUBLIC_` or commit it. The service's
[contract guide](../services/career-service/ANALYSIS_CONTRACTS.md) explains response
modes and limits. Recreate Career after editing settings (rebuild as well only if its image code changed):

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up -d --force-recreate --no-deps career-service
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml restart gateway
```

SCRUM-310 defines the models; J08/J09 now connect Career persistence and CV reads
using separate service credentials. See the setup section below. Profile data is unchanged.

## J08/J09 database setup

Add two new **different** random passwords to your ignored infrastructure `.env`
(generate each with `openssl rand -hex 24`):

```dotenv
CAREER_DB_PASSWORD=YOUR_NEW_RANDOM_PASSWORD
CV_DB_PASSWORD=ANOTHER_NEW_RANDOM_PASSWORD
```

Keep existing MongoDB/SMTP/OTP credentials. Compose runs `mongodb-career-init` to
create missing Career and CV database users on new **or existing** volumes. It
verifies existing credentials and never resets passwords or removes data. Do not
use `down -v` to apply this change. Rebuild the whole stack because CV reads and
gateway routing are now included:

```sh
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml up --build -d
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yaml restart gateway
```

For Career interpretation/research, enable `AI_ENABLED` and set the relevant inference and search keys. Without those settings, temporary import previews and saved reads remain available; model-backed extraction, discovery and research report their unavailable state. Use the Skills Profile upload and review for durable CV context, or deliberately continue Career without a CV. Temporary Career attachments are not durable CV extraction. Structured goals save through the canonical workspace; explicit CV confirmation does not claim job readiness or completed analysis.

## Development tools: plan switch, Start afresh and sample data

With the development override (`dc`), workspace pages (except the full-screen CV review and Career chat) show a **Development** strip with the signed-in account's plan (**Free** or **Premium**), a **Switch to …** button, a **View as** switch (**Member**, **Expert**, **Reviewer**), a **Start afresh** button and a **Load sample data** button.

**Switch to …** calls `PUT /api/v1/profile/dev/account-type` with `{"account_type": "free" | "premium"}` to override the signed-in account’s plan in development and reload the page. Switching to Free leaves any Stripe subscription running. Use **Switch to Premium** to restore access without paying again. If you have no subscription or manual Premium grant, opening Premium Checkout clears the Free override so a successful payment can grant Premium. Career, CV and Roadmap read the effective plan from the session on every request. Switching back to Free keeps existing CVs and applies the Singapore calendar-month allowances to new CV uploads and **Check yourself** quizzes.

**View as** calls `PUT /api/v1/socials/dev/role` with `{"role": "member" | "expert" | "reviewer"}` (and `GET` to read it) to switch the signed-in account between the member, expert and reviewer views, then opens the matching Chats & Socials tab. **Expert** adds one sample verified expert listing to the account, which shows the Expert inbox and removes it again when you switch back; **Reviewer** unlocks the expert-application review queue for the account without listing its email in `SOCIALS_REVIEWER_EMAILS`. The routes exist only when `APP_ENV=development`, are not in the OpenAPI contracts, and the switch is hidden when they return 404.

**Start afresh**, after confirmation, calls `POST /api/v1/<prefix>/dev/reset` on the Career, CV, Assessment, Roadmap, Jobs and Profile services. These delete the signed-in account's goal and chats, CVs and uploaded files, assessments, roadmaps, job applications, and manual skills, which also frees a Free account's one career goal, one CV and one roadmap outline so they can be tried again. The browser also forgets its pending career-goal extraction and remembered job-apply visits. The account, plan, session, onboarding answers and shared job postings stay. The routes exist only when `APP_ENV=development` (set by `compose.dev.yaml`), are not in the OpenAPI contracts, and return 404 otherwise. In-flight background work is not cancelled.

On the Skills Profile (`/cv`), Career goal (`/career-goal/…`), Roadmap (`/roadmap`, `/settings/study`) and Jobs (`/jobs`) pages, the confirmation also offers **Reset … only**, which resets just the services behind that page and reloads it: CV, Profile manual skills and Assessment for the Skills Profile; Career (and the browser's pending goal extraction) for the Career goal; Roadmap for the Roadmap; Jobs (and the browser's remembered apply visits) for Jobs. Other services' data is kept, so it can refer to what was deleted (for example, a roadmap built from a deleted assessment). Other pages offer only the full reset.

The CV reset also releases the account's saved-CV and original-file quota reservations after removing the files. It repairs stale reservations from earlier resets even when the saved-CV list is already empty. Other accounts' reservations remain unchanged. If file cleanup fails, reset returns an error and keeps the affected capacity charged; retry **Start afresh** to finish cleanup.

**Load sample data** shows one button per step: **Sample CV**, **Sample career goal**, **Sample skill evaluation** and **Sample roadmap**. Each calls `POST /api/v1/<prefix>/dev/sample` on CV, Career, Assessment or Roadmap alone, adds that step on top of the account's current data without any model call, and opens the page where the real flow continues. Load them in that order; a step whose inputs are missing fails on its page the way a real run would.

- **Sample CV** uploads a small generated DOCX (`elo-sample-cv.docx`) through the normal upload and returns once it is queued. The page opens the CV review screen (`/cv?review=<cv id>`), which shows processing progress and then the review. The extractor recognises only that document and answers it from a fixed extraction after a short pause; any other upload still goes to the configured model. Answering review questions still uses the configured model.
- **Sample career goal** saves a ready Junior Data Analyst goal, as if extracted from a pasted job description, selects it and opens `/career-goal`.
- **Sample skill evaluation** and **Sample roadmap** start their normal operation (Roadmap with fixed planning settings and automatic acceptance) and open `/cv` or `/roadmap`, which show its progress. Canned answers are built from the live inputs after a short pause per model step and pass the usual validation, so the saved evaluation and roadmap are current and usable like real ones. If the service restarts mid-run, the resumed operation calls the configured model.

Sample data counts as the account's real data: on Free it uses the month's career goal, CV upload and roadmap outline, as a manual run would. Use **Switch to Premium** or **Start afresh** to try generation again. Like the reset routes, the sample routes exist only with `APP_ENV=development` and are not in the OpenAPI contracts.

## Development events and applications

The [development override](../infrastructure/docker/compose.dev.yaml) enables three independent switches. Existing local installations get the defaults when the services are recreated. The base stack and production override omit the switches, including when the private settings contain them.

| Setting | Development default | Effect |
|---|---|---|
| `ELO_EVENT_DISCOVERY` | `true` | Show event discovery and bookmarks. Socials refreshes public event feeds. |
| `ELO_EVENT_HOSTING` | `true` | Allow members to host and join events. Show their dates in Calendar and their notices in the bell. |
| `ELO_JOB_APPLICATIONS` | `true` | Show Search Jobs and the local test employer. Real listings open the employer's site. |
| `ELO_EVENT_REFRESH_SECONDS` | `21600` | Refresh external event sources every six hours. |
| `ELO_EVENT_CACHE_SECONDS` | `86400` | Keep a source's last successful results for up to one day. |

For an existing development stack, run `dc up -d --build frontend socials-service jobs-service notification-service` and then `dc restart gateway` to load the new routes and upstream addresses. To disable a pilot locally, set its switch to `false` in the existing Docker settings and repeat those commands. The development override supplies each switch to the frontend and the services that need it. Turning off hosting hides existing event notices and their unread counts until you turn hosting back on. A service also requires `APP_ENV=development`. No employer credentials are needed for the local test employer. Use synthetic applicant details and a sample CV for the test.

In-app event notices use the existing `NOTIFICATION_INTERNAL_TOKEN`. A blank token leaves registration working but prevents bell notifications. When setting or rotating the token, recreate all three services that use it with `dc up -d notification-service socials-service roadmap-service`.

## Docker hot reload

Use the opt-in [development Compose override](../infrastructure/docker/README.md#hot-reload-during-development)
for Next.js Fast Refresh and Python API reload without rebuilding for source edits.
It keeps the base production-style configuration available and retains MongoDB data.
Run the startup commands yourself with your private settings; agents must not load
or inspect your environment files. Dependencies/image changes, including any change to `packages/elo-shared`, still need rebuilding.


## Career LangGraph and research

Rebuild the Career image once after installing the new LangGraph/checkpointer/tokenizer dependencies. Subsequent source edits use the existing Docker hot reload setup. No LangSmith account or additional database server is required.

Use `AI_ENABLED=true` with `OPENROUTER_API_KEY` or `CAREER_LLM_API_KEY`.

Most model and search workflows pause on HTTP 429 using the provider's retry delay.
If an Opportunity Intelligence category fails, the saved goal and successful
categories remain available. A retry can reuse those results.

All model stages, including public query planning and usefulness assessment, use
the configured Career model. Research keeps the six-query/three-useful-source bound and exact
citation checks; no Google grounding or additional credential is introduced.
Rebuild/recreate Career after applying these code/configuration changes.

### Opportunity Intelligence

The saved goal researches interviews, internship experience, career progression, conversion outcomes
and company culture. A [full uncached run](../services/career-service/tests/test_opportunity.py)
sends one request per category, five in total. `OPPORTUNITY_ENABLED=true`
enables it when `AI_ENABLED`, Career storage, and OpenAI web search with a key and model are configured.

Compose defaults to `OPPORTUNITY_ENABLED=true`, `OPPORTUNITY_FRESHNESS_HOURS=168`
and `OPPORTUNITY_INCOMPLETE_HOURS=1`. Removed `OPPORTUNITY_*`
values in an existing private file are ignored, and values still listed keep overriding these
defaults. See the [settings, API and design](../services/career-service/OPPORTUNITY_INTELLIGENCE.md).
MongoDB indexes/job recovery are automatic. Existing goals/research need no destructive
migration. Paid provider access and live response quality require your own setup;
normal tests use synthetic data/providers.
If research is unavailable, its API/UI reports the specific disabled or missing
capability rather than a generic request to configure all keys. Rebuild/recreate
Career and the frontend to apply source changes in production-style Docker;
restarting an existing image alone does not install edited code.

### Conversational career discovery

The configured Career model and research credentials also support the discovery route.
Optional `DISCOVERY_*` sample/freshness limits and rebuild instructions are described
in [Career Discovery](../services/career-service/CAREER_DISCOVERY.md). Rebuild both
Career and frontend after source changes; production containers do not mount source.

## Session and verification boundaries

There is no new five-minute inactivity lock. Recoverable session checks preserve drafts; actual expiry/revocation, sign-out and account changes clear private state. Browser reload/discard and confirmed navigation can lose unsent React-memory drafts. CV history is saved on the server, separately from unsent text.

Startup/configuration commands in this guide are for the user to run with private settings. Agents may read/edit the public `infrastructure/docker/.env.example` template and validate it against Compose. Agents must not read or load private environment files. Automated verification uses isolated resources and explicit synthetic settings. Existing recordings from before an integration demonstrate that earlier build, not the newly merged application.

See the [public template](../infrastructure/docker/.env.example) for active settings. Remove obsolete model and search settings from your private file.

## Jobs service

Add one new required value to your private `infrastructure/docker/.env` without changing existing passwords. Compose refuses to start without it, including for the other services:

```sh
JOBS_DB_PASSWORD=   # generate with: openssl rand -hex 24
```

Then rebuild with your usual Compose command. The `mongodb-jobs-init` job adds the Jobs database user to existing volumes without changing other data. `jobs-service` fetches listings when users search, using no provider API key. No catalogue seeding or sync worker is required. Recreate the stack with `--remove-orphans` to stop a previously deployed `jobs-sync` container; existing saved applications are preserved.

To change employers, edit [`sources.json`](../services/jobs-service/app/sources.json) and rebuild `jobs-service`.

The [development override](#development-events-and-applications) enables Find jobs, Saved and Applications. Use a disposable Free account and the development sample CV to [exercise local submission](../services/jobs-service/APPLICATIONS.md#try-the-local-receiver). No employer API key is used. All real applications remain on the employer site.

## Analytics (Umami)

The stack runs self-hosted [Umami](https://github.com/umami-software/umami) with its own PostgreSQL database. Before starting or rebuilding, set `UMAMI_DB_PASSWORD` and `UMAMI_APP_SECRET` in `infrastructure/docker/.env`, generating each with `openssl rand -hex 24`. Compose refuses to start without them, including for the other services. Preserve the database password: editing it later does not update the existing database.

1. Run `dc up -d --build`, then `dc restart gateway`.
2. Open the dashboard at `http://127.0.0.1:3001`. On a server, run `ssh -L 3001:127.0.0.1:3001 <server>` on your computer first. Change the port with `UMAMI_DASHBOARD_PORT`.
3. Log in as `admin` with password `umami` and change the password immediately.
4. Add a website and copy its website ID into `UMAMI_WEBSITE_ID`.
5. Rebuild the frontend with `dc up -d --build frontend`, then `dc restart gateway`.

Blank `UMAMI_WEBSITE_ID` keeps analytics off. The gateway publishes only the tracker at `/analytics/script.js` and event collection at `/analytics/api/send`; the dashboard is never public. Umami derives an approximate location from the client IP address and does not store the address. `umami-retention` deletes events and sessions older than `UMAMI_RETENTION_DAYS` (default 365) once a day. Data lives in the `umami_data` volume.

### Admin reporting

The [private portal](production.md#private-admin-portal) reads aggregate reports directly from the self-hosted Umami service. Set `UMAMI_WEBSITE_ID` to the website UUID. Give a dedicated reporting user view-only access to the team that owns that website. Signing in to Umami alone does not grant access to a different user's personal website.

Self-hosted Umami includes API keys without a paid subscription. Open the dashboard (locally at http://127.0.0.1:3001 by default), sign in as the reporting user, open the profile menu and choose **Create key** under [Settings → API keys](https://docs.umami.is/docs/api/authentication). Copy the key when shown. If lost, create a replacement and revoke the old key. Put it in `UMAMI_REPORT_API_KEY` in the private deployment settings. Only the portal receives this key. The key takes precedence over the existing `UMAMI_REPORT_USER` and `UMAMI_REPORT_PASSWORD` login, which works for accounts without two-factor authentication. Keep two-factor authentication enabled when using a key.

Recreate the portal after changing settings. Website traffic, browser timings and error reports share these credentials. In **Admin → Overview → Website traffic**, use **Retry Umami** after correcting team permissions or restoring the service. Reports can show zero visits on a connected site. Changing the website ID also requires rebuilding the frontend for event collection.

## Network

Set `SOCIALS_DB_PASSWORD` in `infrastructure/docker/.env` before starting or rebuilding the stack. Generate a separate value with `openssl rand -hex 24`. The `mongodb-socials-init` job creates the scoped `elo_socials` user on both new and existing MongoDB volumes.

To enable expert application review, set `SOCIALS_REVIEWER_EMAILS` in the same file to comma-separated verified login addresses, for example `reviewer@example.test,second@example.test`. Blank disables review. Socials trims entries and compares them case-insensitively with the current verified login email. Work emails on applications never grant access. Recreate `socials-service` after changing the list. [Reviewer access](../services/socials-service/SPEC.md#application-review) excludes the other pilot operations.

## Notifications

Set `NOTIFICATION_DB_PASSWORD` in `infrastructure/docker/.env` before starting or rebuilding the stack. Generate a separate value with `openssl rand -hex 24`. The `mongodb-notification-init` job creates the scoped `elo_notification` user on both new and existing MongoDB volumes.

`NOTIFICATION_INTERNAL_TOKEN` is the shared secret services send to create notifications. Generate it with `openssl rand -hex 32`. Blank keeps the bell working but refuses every service notification with HTTP 503. Recreate `notification-service`, `socials-service` and `roadmap-service` after changing it.

## Optional calendar sync

Calendar connections are off by default. The .ics export works independently. Roadmap accepts new Google Calendar connections only with `APP_ENV=development`. The development Compose override sets this mode and enables Connect when the settings below are present. Production shows Google Calendar as "coming soon". Existing connections can still sync, change calendars and disconnect.
Set the following in the private Docker configuration and rebuild Roadmap and the frontend. Use HTTPS outside local development.

- Set `ROADMAP_CALENDAR_KEY` to a dedicated Fernet key generated with `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` in the Roadmap environment. Keep it private and stable across restarts. Replacing it requires reconnecting calendars.
- For Google, enable Calendar API for the web OAuth client identified by `GOOGLE_CLIENT_ID`. Supply `ROADMAP_GOOGLE_CLIENT_SECRET` to Roadmap and register the exact `ROADMAP_GOOGLE_REDIRECT_URI` ending in `/calendar-oauth.html`. The local default is `http://127.0.0.1:8080/calendar-oauth.html`. Configure [Google consent](https://developers.google.com/workspace/calendar/api/auth) for calendar list read access and event read or edit access. Keep callback query strings out of upstream logs.
- For Apple, users share each iCloud calendar they want elo to read as Public and paste one `webcal://pNN-caldav.icloud.com/published/2/…` link per calendar (up to 10). Anyone with a link can view that calendar. Apple calendars are read only, and elo never asks for or stores an Apple password. Roadmap removes Apple connections saved with a password before this change at service start, so those users reconnect with a link. Stop sharing the calendar at Apple to invalidate the link.

Choose calendars in Profile → Settings or before study blocks, and change or remove them later without reconnecting. To separate study sessions, create a calendar in Google first and select it as the editable destination. Disconnecting stops refreshes and leaves existing events there.

## Assessment and Roadmap adviser

All user-configurable deployment inputs belong in the single ignored `infrastructure/docker/.env` file. The public [`infrastructure/docker/.env.example`](../infrastructure/docker/.env.example) documents them, including the new Assessment and Roadmap settings below. If you already have a private `.env`, add only the missing entries yourself; do not overwrite it by copying the template again. No additional environment file is needed in either service folder.

| Variable | Purpose |
|---|---|
| `ASSESSMENT_DB_PASSWORD` | New scoped `elo_assessment` MongoDB user/database |
| `ROADMAP_DB_PASSWORD` | New scoped `elo_roadmap` MongoDB user/database |
| `ASSESSMENT_LLM_API_KEY` | Server-only cloud credential for evidence comparison |
| `ROADMAP_LLM_API_KEY` | Server-only cloud credential for adviser recommendations |
| `ROADMAP_DECISIONS_MODEL`, `ROADMAP_DECISIONS_BASE_URL` | Optional next-week and Free task curation checks. Defaults are `gpt-6-luna` and `https://api.openai.com/v1` |
| `ROADMAP_DECISIONS_API_KEY` | Server-only credential. Blank reuses `ROADMAP_LLM_API_KEY` only when both base URLs are OpenAI v1. Without a usable key, Roadmap skips classification and still checks planning windows and task dates |
| `ROADMAP_DECISIONS_TIMEOUT_SECONDS` | Whole seconds from 1 to 15, default 5 |
| `ASSESSMENT_LLM_MODEL`, `ROADMAP_LLM_MODEL` | Independent model identifiers; absent settings fall back to OpenRouter defaults |
| `ASSESSMENT_LLM_BASE_URL`, `ROADMAP_LLM_BASE_URL` | Independent OpenAI-compatible HTTPS endpoints |
| `ASSESSMENT_LLM_ALLOW_HTTP`, `ROADMAP_LLM_ALLOW_HTTP` | HTTP permission for synthetic fixture providers only; also requires `APP_ENV=development` |

Generate only the new database passwords locally, then paste the printed lines into `infrastructure/docker/.env`:

```sh
for setting in ASSESSMENT_DB_PASSWORD ROADMAP_DB_PASSWORD; do
  printf '%s=%s\n' "$setting" "$(openssl rand -hex 24)"
done
```

Keep passwords already associated with existing database users. Keep the HTTPS base URLs and disabled HTTP flags, and add keys from your provider account to the same private file:

```dotenv
ASSESSMENT_LLM_API_KEY=YOUR_OPENROUTER_API_KEY
ASSESSMENT_LLM_MODEL=openai/gpt-4o-mini
ROADMAP_LLM_API_KEY=YOUR_OPENROUTER_API_KEY
ROADMAP_LLM_MODEL=openai/gpt-4o-mini
```

For a completely fresh installation only, generate each of `MONGO_ROOT_PASSWORD`, `PROFILE_DB_PASSWORD`, `CAREER_DB_PASSWORD` and `CV_DB_PASSWORD` separately with `openssl rand -hex 24`, and generate `OTP_HASH_SECRET` once with `openssl rand -hex 32`. Never regenerate these merely to rebuild an existing stack.

Both services can use `OPENROUTER_API_KEY` with the OpenRouter endpoint, or their own service-specific provider keys. Neither borrows Career's credential. Empty model settings leave saved data readable with a clear unavailable-adviser state. Use strong distinct database passwords compatible with the existing Compose Mongo URI interpolation (URI-safe characters). The planning initializer creates missing users and checks existing credentials without resetting them. Preserve credentials for existing database users.

Rebuild using the existing Compose workflow after applying configuration. Profile/CV/Career Docker build contexts now use the repository root so all install the same `packages/elo-shared` registry package. New services expose no host ports and access foreign data only through owner-authenticated APIs. Do not rebuild the user's running stack as part of a test. Shared package or dependency changes require image rebuilds.

For direct Python development, install `packages/elo-shared` before installing a service. Assessment and Roadmap each use their own `MONGODB_URI`/`MONGODB_DATABASE`; defaults are `elo_assessment` and `elo_roadmap`. Internal URLs are `PROFILE_SERVICE_URL`, `CV_SERVICE_URL`, `CAREER_SERVICE_URL` and `ASSESSMENT_SERVICE_URL`. The gateway exposes `/api/v1/assessments` and `/api/v1/roadmaps`; the UI stays at `/roadmap`.

To use a real model for Roadmap, configure both Assessment and Roadmap, because generating a roadmap runs Assessment first. With the OpenRouter template they share `OPENROUTER_API_KEY`; CV and Career can use that same key for creating the CV and goal. For direct OpenAI, set each service's `*_LLM_BASE_URL=https://api.openai.com/v1`, its own OpenAI key and an OpenAI model. Rebuild with `docker compose --env-file .env -f compose.yaml up --build -d assessment-service roadmap-service` from `infrastructure/docker`. Roadmap and Assessment call providers through the OpenAI Python SDK; no Google SDK is needed.

Older extracted goals will not gain job dates automatically because their raw JDs are not retained. The adviser can discuss a user-selected preparation target; a new JD extraction can capture sourced application/interview/start wording. Existing CV skill keys and manual attachments are preserved. A null new canonical ID means unresolved mapping, not missing capability.

Existing private `AI_TIMEOUT_SECONDS`, `AI_RETRIES`, `OPPORTUNITY_TIMEOUT_SECONDS`,
`OPPORTUNITY_RUN_SECONDS`, `CAREER_RESEARCH_TIMEOUT_SECONDS`, `CAREER_RESEARCH_MAX_TOOL_CALLS`,
`CAREER_LLM_PROVIDER` and `CAREER_LOCAL_TIMEOUT_SECONDS` entries are no longer read.

### Skills Profile deployment update

The summary-first Skills Profile adds shared Python schemas used by Profile and CV,
plus frontend controls. Rebuild the Profile, CV and frontend images when applying
this update; application-only hot reload does not install a changed shared package.
No new environment setting, database or model credential is required. Existing
`CV_LLM_*` settings also serve guided intake, question writing and semantic support
checks. The owner-embedded profile and namespaced mutation receipts are additive;
existing CV histories, manual declarations and onboarding fields are retained.
