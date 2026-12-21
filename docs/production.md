# Elo’s first production deployment

Use a separate Ubuntu host and a fresh database for the first release. Keep the Mac on its current development project, local credentials, database and hot reload. Nothing in this guide requires copying local accounts, CVs or private configuration to the server.

| | Development on the Mac | Production on the server |
|---|---|---|
| Compose project | `elo-profile` with `compose.dev.yaml` | `elo-production` with `compose.production.yaml` |
| Entry point | `http://127.0.0.1:8080` by default | One public HTTPS hostname, Caddy → NGINX |
| Storage | Existing local volume, MongoDB 8.2 | New private MongoDB 8.0 volume and persistent TLS storage |
| Payments | Stripe sandbox and CLI listener | Disabled until live keys, Prices and signed webhook are ready |

This is a single-server setup. Host outages affect both the app and database. It has no automatic failover or off-host backup job. The [MongoDB lifecycle table](https://www.mongodb.com/legal/support-policy/lifecycles) lists 8.0 support through October 2029. Never mount an existing 8.2 volume into 8.0. Atlas is a separate future deployment option.

## 1. Prepare an empty server

Keep the server order separate from going public. Confirm the agreed total with taxes and extras, backup choice and cost review date before paying. A stopped instance still incurs charges. Enable Vultr two-factor authentication and store recovery codes privately.

- Select Singapore Shared CPU `vc2-4c-8gb`, Ubuntu 24.04 LTS x64, one instance, limited user login and public IPv4 only. Set the hostname and label to `elo-beta-sg`.
- Attach your public Ed25519 key and a [Vultr firewall group](https://docs.vultr.com/products/network/firewall-groups) with just TCP 22 from the administrator’s current public IPv4 followed by `/32`. Check the address again if the network changes. Leave 80 and 443 closed and DNS unchanged at this stage.
- In Vultr View Console, run `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Wait if the console is unavailable. On the Mac run `ssh -o IdentitiesOnly=yes -i "$HOME/elo_vultr" linuxuser@SERVER_IP` using the instance IPv4. Compare the SHA256 fingerprint **before** accepting. The server fingerprint differs from your personal key fingerprint.
- Confirm the login, then leave the machine empty until installation is agreed. Give each administrator a separate key and login. Never share a private key, passphrase or recovery codes.

## 2. Configure the server after installation is approved

Apply Ubuntu security updates, reboot if needed and install [Docker Engine and the Compose plugin](https://docs.docker.com/engine/install/ubuntu/). Use a current Compose release supporting `!reset`. Confirm `uname -r`, `docker compose version` and `docker run --rm mongo:8.0 mongod --version` work on this host. Use a supported Ubuntu kernel if MongoDB refuses to start. Do not bypass its compatibility check. The commands below assume Docker access on this dedicated server.

Put the reviewed release in a clean checkout, including the production files. Run the following from its root. On a **new host only**, create the private settings file once. Keep a recovery copy in a password manager. Avoid shell history, terminal recordings and shared logs.

```sh
(umask 077; test -e infrastructure/docker/.env || cp infrastructure/docker/.env.example infrastructure/docker/.env)
chmod 600 infrastructure/docker/.env
```

Edit that file privately on the server. Keep the development file on your Mac as it is. Use the public [variable template](../infrastructure/docker/.env.example) for the full list. Single-quote literal values containing dollar signs. Leave the template’s model references expandable.

| Settings | Production value |
|---|---|
| `APP_ENV`, `ELO_DOMAIN` | `production` and a domain you control, e.g. `app.example.org`. Replace this example everywhere. Use just the hostname, with no port or slash. The override removes the local gateway port. |
| `AUTH_MODE`, `GOOGLE_CLIENT_ID` | `email` with a blank `GOOGLE_CLIENT_ID` for email alone. A client ID shows Google beside email in either mode; `google` mode requires it. Never use `local_test`. See below. |
| `OTP_HASH_SECRET` | Generate once with `openssl rand -hex 32`. Keep it stable across deployments. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | Use a dedicated transactional SMTP provider (e.g. Resend or Postmark) on a verified sender domain or subdomain such as `no-reply@mail.<ELO_DOMAIN>` with authenticated STARTTLS on 587 or SSL on 465. Publish SPF, DKIM and DMARC DNS records; consumer `@gmail.com` senders frequently land in spam. Replace the example sender. Verify SMTP connectivity after startup with `elo_prod exec profile-service python -m app.core.mail --check`. Email is required even with Google sign-in. |
| `MONGO_ROOT_PASSWORD` and `{PROFILE,CAREER,CV,ASSESSMENT,ROADMAP,JOBS,SOCIALS,NOTIFICATION}_DB_PASSWORD` | Run `openssl rand -hex 24` separately for each of the nine passwords. Preserve them after initialisation. Editing them later does not rotate existing users. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `AI_ENABLED` | Use a separate production project/key and a tested model or preset. Enable Career AI for launch. Verify strict JSON schema and reasoning support for each enabled model. Leave service overrides blank if using the shared key. Keep all `*_LLM_ALLOW_HTTP` false. |
| `CAREER_RESEARCH_API_KEY`, `CAREER_RESEARCH_MODEL` | Supply a direct OpenAI project key and an accessible web-search model for research and Opportunity Intelligence. Check [model routing and optional Decisions keys](setup.md#career-model-and-search-configuration). OpenRouter credentials do not authorise direct OpenAI calls. Keep CV Decisions off unless tested. Set provider budgets and alerts. |
| `UMAMI_DB_PASSWORD`, `UMAMI_APP_SECRET` | Run `openssl rand -hex 24` separately for each. Required before the next deployment. |
| `UMAMI_WEBSITE_ID` | Leave blank until you create the website in the [analytics dashboard](setup.md#analytics-umami), reached through `ssh -L 3001:127.0.0.1:3001 <server>`. Change the default login immediately, then rebuild the frontend. |
| `NOTIFICATION_INTERNAL_TOKEN` | Run `openssl rand -hex 32`. Blank refuses every service notification. See [Notifications](setup.md#notifications). |
| Calendar and Stripe | Leave their optional secrets blank until configured below. |

### Browser data

The production override sets the fixed build flag `NEXT_PUBLIC_ELO_PRODUCTION=1`. The frontend
accepts only this flag, the public Google client ID, the public Umami website ID and the optional [Calendar coming soon flag](setup.md#optional-calendar-sync) as build arguments. The deployment check
rejects frontend secrets, runtime environment overrides and additional build arguments. The image
build checks public assets and static chunks for source maps, development API calls and common
credential formats. This pattern check cannot detect every secret. Keep private data out of those files.

The production edge sends one day of HTTPS enforcement for the current hostname, disables API
response storage and blocks development API calls. Keep TLS active. After deployment, confirm
`Strict-Transport-Security: max-age=86400` over HTTPS and `Cache-Control: private, no-store` on
API responses. Existing tabs need a reload to pick up the cleanup of previously stored drafts.

### Google sign-in and optional Calendar

1. Create a separate production project in [Google Auth Platform](https://console.cloud.google.com/auth/overview). Set branding, support email, authorised domain, home page and privacy policy. Choose the audience, add testers during testing and publish for external users when ready. Check [verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) for requested scopes.
2. Create a [Web application OAuth client](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid). Register the exact JavaScript origin `https://app.example.org`. Elo uses a Google Identity Services JavaScript callback for sign-in. It needs only the public client ID. Assign it to `GOOGLE_CLIENT_ID`. Rebuild the frontend whenever the ID changes and recreate Profile. The frontend and Profile must agree on the ID. Keep localhost on the development client.
3. **Calendar is optional.** To enable it, enable Google Calendar API in the same project. Add `https://app.example.org/calendar-oauth.html` as an authorised redirect URI. Production derives `ROADMAP_GOOGLE_REDIRECT_URI` from `ELO_DOMAIN`. Set `ROADMAP_GOOGLE_CLIENT_SECRET` on the server and generate a separate `ROADMAP_CALENDAR_KEY` using the [Calendar setup instructions](setup.md#optional-calendar-sync). Keep it stable for encrypted tokens. Elo requests `calendar.calendarlist.readonly` and either `calendar.events.readonly` or `calendar.events`. Verify consent, reconnect and disconnect with a test calendar.

### LinkedIn sign-in (optional)

1. In the [LinkedIn Developer Portal](https://www.linkedin.com/developers/apps), create an app linked to your company page and add the **Sign In with LinkedIn using OpenID Connect** product. elo requests only the `openid`, `profile` and `email` scopes; it reads the verified email and name and never imports a photo or work history.
2. Under **Auth**, add the exact redirect URL `https://app.example.org/linkedin-oauth.html`.
3. Set `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` and `LINKEDIN_REDIRECT_URI` together in the server's `.env`; leave all three blank to hide the button. The deployment check rejects a partial set or a redirect that does not match `https://${ELO_DOMAIN}/linkedin-oauth.html`. Only Profile receives these values. Recreate `profile-service` after changing them.
4. Test registration, sign-in, the display-name confirmation and that signing in with LinkedIn using the email of an existing email or Google account creates a separate account rather than linking to it.

### Stripe live payments

Start with all five `STRIPE_*` entries empty for an unpaid beta. This keeps checkout disabled and permits complimentary trials. Rehearse payments in a [separate sandbox](setup.md#stripe-premium-billing). Never reuse the sandbox database or CLI signing secret for live billing.

1. Complete [Stripe activation and go-live checks](https://docs.stripe.com/get-started/checklist/go-live). Enable card payments. Create a live fixed recurring SGD 7.99 monthly Premium Price and optionally a live one-time SGD 1.99 roadmap week Price, matching the current product plan. Confirm the amount and currency before enabling payments.
2. In the live [customer portal](https://docs.stripe.com/customer-management/configure-portal), enable payment method updates, invoice history and cancellation. Keep plan switching and quantity changes disabled.
3. In Workbench, register a [snapshot webhook](https://docs.stripe.com/webhooks) for your own account at `https://app.example.org/api/v1/profile/billing/webhook`. It needs a reachable HTTPS site. Select all nine events below.

```text
checkout.session.completed
checkout.session.async_payment_succeeded
customer.subscription.created
customer.subscription.updated
customer.subscription.deleted
customer.subscription.paused
customer.subscription.resumed
invoice.paid
invoice.payment_failed
```

4. Set `STRIPE_SECRET_KEY` to the live server key, `STRIPE_WEBHOOK_SECRET` to this endpoint’s signing secret, `STRIPE_PREMIUM_PRICE_ID` to the recurring Price ID and `STRIPE_APP_ORIGIN` to `https://app.example.org`. Set `STRIPE_WEEK_PRICE_ID` only if selling weeks. Recheck and redeploy. Confirm successful signed deliveries, plan reconciliation, cancellation and week credit before inviting paying users. Never use test cards in live mode. Real payments require explicit authorisation.

## 3. Validate and start

Define this helper in the server shell from the repository root. Always use both files and the dedicated project. Do not include development, fixture or test overrides. Run in a clean shell without exported development settings.

```sh
elo_prod() {
  docker compose --project-name elo-production --env-file infrastructure/docker/.env \
    -f infrastructure/docker/compose.yaml -f infrastructure/docker/compose.production.yaml "$@"
}
elo_prod config --format json | python3 infrastructure/docker/check_production.py
```

Keep the pipe intact. Rendered Compose configuration contains credentials. The checker prints only findings and checks configuration structure. Verify provider access separately. Fix any failure before proceeding.

```sh
elo_prod --parallel 2 build
elo_prod up -d --wait --wait-timeout 180 mongodb
elo_prod up -d --wait --wait-timeout 180 --no-build
elo_prod ps --all
```

Confirm the four database initialisers exit with code 0, long-running containers stay up and services with health checks become healthy. The API probes check listening sockets. The gateway checks Profile configuration. Verify private startup with `elo_prod exec gateway wget -qO- http://127.0.0.1/api/v1/profile/auth-config`. Confirm development tools are disabled. Caddy needs public DNS and web ports for a public certificate. The Umami dashboard stays on the server’s loopback interface.

**Public launch is a separate step.** Once approved, the DNS owner should point the chosen hostname’s A record at the server IPv4. Leave AAAA absent for this IPv4-only host. Use direct DNS without another proxy. Allow inbound TCP 80 and 443 for the public site on the Vultr firewall. Keep SSH restricted and all other ports private. Caddy acquires and renews HTTPS certificates. Only Caddy publishes public container ports. Check [Docker firewall behaviour](https://docs.docker.com/engine/network/packet-filtering-firewalls/) before changing the host firewall.

```sh
curl -I http://app.example.org/
curl -fsSI https://app.example.org/
curl -fsS https://app.example.org/api/v1/profile/auth-config
curl -sS -o /dev/null -w '%{http_code}\n' https://app.example.org/internal/v1/profile
curl -sS -o /dev/null -w '%{http_code}\n' https://app.example.org/api/v1/profile/billing
```

Expect HTTPS redirection, a valid TLS response, the intended auth mode with `development_tools_enabled=false`, then 404 and 401. Test a new account, OTP, Google sign-in, LinkedIn sign-in if configured, reload, sign-out, password reset and a synthetic CV → goal → evaluation → roadmap journey. Check actual model access, costs, memory, disk, latency and restart recovery under expected concurrency. Review user-facing privacy, retention, support, refund and cancellation information before collecting real data.

## 4. Deploy from GitHub

The [Deploy production workflow](../.github/workflows/deploy.yml) runs only when someone starts it: **Actions → Deploy production → Run workflow**, on `main`. It requires a passed `Test gate` for that commit, checks it out on the server and runs [deploy.sh](../infrastructure/docker/deploy.sh). After a successful start it removes every image no container uses and build cache older than seven days. Rolling back therefore means reverting on `main` and deploying again, which rebuilds.

Complete sections 1–3 once by hand first. The server checkout must be a `git clone` of the repository with its private `.env`, and the deploy user must be able to run `docker` without `sudo`.

The workflow reaches the server over [Tailscale](https://tailscale.com/kb/1276/tailscale-github-action), so the firewall rule in section 1 that limits TCP 22 to the administrator stays as it is.

1. In the Tailscale admin console, add `tag:ci` and `tag:server` to the access policy and allow `tag:ci` to reach only TCP 22 on `tag:server`. Remove the default allow-all rule, or it still grants `tag:ci` everything.

```json
"tagOwners": {
  "tag:ci": ["autogroup:admin"],
  "tag:server": ["autogroup:admin"]
},
"grants": [
  {"src": ["autogroup:member"], "dst": ["*"], "ip": ["*"]},
  {"src": ["tag:ci"], "dst": ["tag:server"], "ip": ["tcp:22"]}
]
```

2. [Install Tailscale](https://tailscale.com/download/linux) on the server, run `sudo tailscale up --advertise-tags=tag:server` and note `tailscale ip -4`.
3. Create an OAuth client with the writable `auth_keys` scope and the tag `tag:ci`.
4. Create a key used only for deployment with `ssh-keygen -t ed25519 -f elo_deploy -N ''`. Append `elo_deploy.pub` to the deploy user's `~/.ssh/authorized_keys`.
5. In **Settings → Environments**, create `production`. Limit deployment branches to `main`. Add required reviewers to restrict who can release.
6. Add these to that environment:

| Name | Kind | Value |
|---|---|---|
| `TS_OAUTH_CLIENT_ID` | secret | OAuth client ID |
| `TS_OAUTH_SECRET` | secret | OAuth client secret |
| `DEPLOY_HOST` | secret | Server Tailscale IPv4 |
| `DEPLOY_USER` | secret | SSH login |
| `DEPLOY_SSH_KEY` | secret | Contents of the private `elo_deploy` file |
| `DEPLOY_KNOWN_HOSTS` | secret | The Tailscale IPv4, a space, then the contents of the server's `/etc/ssh/ssh_host_ed25519_key.pub` |
| `DEPLOY_PATH` | variable | Absolute path of the server checkout |

## Complimentary Premium trials

Use the server shell with the `elo_prod` helper above. Users first create and verify their accounts. Run the lookup and enter the email at its hidden prompt. If there are multiple results, match the login provider. Select the returned UUID and an inclusive last day in Singapore.

```sh
elo_prod exec profile-service python -m app.premium_trial lookup
elo_prod exec profile-service python -m app.premium_trial grant ACCOUNT_UUID --through YYYY-MM-DD
```

Run lookup again to check the date. The user can refresh **My profile → Plan and billing** to see Premium. Tell them the end date separately. No card, Stripe subscription, automatic renewal or charge is created. Access expires at the next Singapore midnight after the last day. Saved work remains. To end the trial early, supply the same date.

```sh
elo_prod exec profile-service python -m app.premium_trial revoke ACCOUNT_UUID --through YYYY-MM-DD
```

Grants are limited to verified Free accounts with no linked Stripe customer or active trial. Even an abandoned checkout can create a Stripe link. This protects open checkouts and paying users. A Stripe `trialing` subscription does not confer Elo Premium. Do not use the synthetic fixture, development switch or bought-week field for production trials.

## Invited Premium (UAT testers)

Invite people by email, before or after they create an account. Premium has no end date and involves no card or charge. It applies the first time the verified account loads the app with exactly that email, and shows a one-time thank-you popup. An account with a live Stripe subscription is skipped.

Put one email per line in a private file outside the checkout, then:

There are two popups. `invite --uat` thanks first-round UAT testers (Pip blows a kiss). Plain `invite` is for later Premium grants (Pip holds a thank-you sign).

```sh
elo_prod exec -T profile-service python -m app.premium_trial invite --uat < /path/to/emails.txt
elo_prod exec profile-service python -m app.premium_trial invited
```

When payment becomes required, tell these people first; elo does not notify them. Then end their Premium by passing their emails to `uninvite`:

```sh
elo_prod exec -T profile-service python -m app.premium_trial uninvite < /path/to/emails.txt
```

## Ongoing operations

- Before launch, arrange encrypted off-host database backups, protect the keys separately and restore a sample into an isolated environment. Include all service databases, original uploads, indexes and matching credentials. Record the backup interval, retention, recovery owner and acceptable data loss. A host snapshot alone does not verify database recovery.
- Monitor HTTPS, certificate expiry, auth and payment failures, webhook retries, provider cost, disk and memory. Keep logs private. Check backup restore and restart recovery after updates. Review the Vultr bill on the agreed date.
- For updates, keep the last working release and a verified backup. Re-run the check, build and start commands, then `elo_prod restart gateway` so NGINX resolves recreated services and the trusted edge again. Reload changed Caddy configuration with `elo_prod exec edge caddy reload --config /etc/caddy/Caddyfile`. Repeat the public checks.
- If launch fails, close public web access, retain the database and certificate volumes, revert to the last compatible release, rebuild and verify. Review schema compatibility before rolling back. Never use `down -v` on production.

## Private admin portal

The optional `admin` Compose profile runs the portal in a separate process with its own database. Choose the workspace entry below for access outside the VPN. The original VPN listener on **127.0.0.1:8443** remains available for private installations. Never publish the loopback listener or a database port.

### Workspace entry at elocareers.com/admin/

1. Keep the existing public HTTPS hostname and DNS. Set `ADMIN_OWNER_EMAIL` in the private deployment settings to the sole owner's verified elo address. A blank value disables workspace entry. Review existing membership on the private portal first. Existing enrolled members keep their permissions and can use workspace entry when enabled. Other owner identities cannot sign in while this setting is active. Use a controlled server recovery channel.
2. Set the reporting, database, SMTP and Umami values in provisioning step 2. Generate a separate `ADMIN_RECORDS_TOKEN` with `openssl rand -hex 32` for cross-service records. Never reuse a signing or grant credential. Set up Google Forms below. Deploy all services together with the first three commands in step 3. Skip private DNS and certificate setup when using only the workspace.
3. If the owner is already enrolled, keep their existing authenticator. For a new owner run the command in step 5 once. This sends a 30-minute invitation code to the configured owner. They must sign in to elo with that verified address, complete setup, and open **Admin** from the workspace or mobile **More** menu. Use **Use an invitation code** to enrol with a separate password and authenticator. Subsequent admin sign-ins require both. The workspace cookie alone cannot open records.
4. From **Team access**, invite approved colleagues using their verified elo addresses. Choose **View and grant Premium** plus **Read user records** for analysts who need both rights. These include analytics. For existing members, enable the permissions individually. Neither permission allows team management. No invitation or privilege is created merely by registering a customer account.
5. Verify in a separate browser that a non-member sees no Admin link and gets 404 for `/admin/` and `/admin/api/me`. Test the approved account outside the VPN. Confirm the second sign-in, the expected tabs and denial after revocation. Access is rechecked against the current elo session and admin membership on every request. Both pages share a browser origin, so treat any customer-site script change as security-sensitive.
6. To turn off workspace access, clear `ADMIN_OWNER_EMAIL` and recreate the portal. Review any legacy owners before reverting to private-only mode. Keep the existing encrypted settings and volumes.

### Premium waitlist

Enable the [Google Forms API](https://developers.google.com/workspace/forms/api/reference/rest/v1/forms.responses/list) for a dedicated service account. Grant the account access to read the intended form and its responses only. Confirm the editor ID matches `WAITLIST_FORM_ID` in the public settings template and set that ID explicitly on existing installations. Put compact, single-line service account JSON in `WAITLIST_SERVICE_ACCOUNT_JSON` using single quotes to preserve escaped newlines. Only Profile receives it. Recreate Profile after changes. Do not print the rendered configuration.

The form needs exactly one required text question titled **Email**. Use the verified elo address. This is a typed answer, not proof of Google account ownership. Profile reads the latest submission per normalised address on refresh and again at grant time. It does not persist form contents. Missing permission, an ambiguous field or a failed read blocks grants. Verify using a controlled test account, including an unmatched submission and a link click without submission.

### Provisioning for private network access

1. Keep the hostname out of public DNS, including wildcard records. Provide a private DNS entry and a private TCP forward from port 443 on the VPN to the server's loopback port 8443. Restrict the forward to authorised team devices. A VPN with split DNS and a TCP proxy such as [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) can supply this. Do not publish the listener, configure public forwarding or bypass the workspace membership check. Check for port conflicts with the existing public edge. The forwarding service must preserve TLS through to Caddy.
2. Set separate values for `ADMIN_INTERNAL_TOKEN` and `PORTAL_DB_PASSWORD` in the server's private deployment settings. Generate each with `openssl rand -hex 32`. Keep the Mongo password stable on later deployments. Configure `UMAMI_REPORT_USER` and `UMAMI_REPORT_PASSWORD` for a dedicated read-only user with access to the site identified by `UMAMI_WEBSITE_ID`. Use the existing encrypted SMTP settings for invitations. No administrator credentials belong in the customer frontend.
3. Use the production helper from this guide. Include the admin profile in subsequent releases. Ensure the Profile, gateway and frontend changes ship together. Rebuild the frontend if the Umami site ID changed. Existing private settings do not inherit new values from the template.

```sh
elo_prod --profile admin config --format json | python3 infrastructure/docker/check_production.py
elo_prod --profile admin up -d --build
elo_prod restart gateway
elo_prod --profile admin exec -T admin-edge cat /data/caddy/pki/authorities/local/root.crt > elo-admin-root.crt
```

4. Use the public root certificate from the authenticated server session to establish trust on managed devices. Verify its fingerprint over a trusted channel before installation. Protect the Caddy certificate volume and never export the signing key. For cross-browser access without installing a private root, use the [DNS certificate procedure](#private-admin-certificate) below. Hostname-specific Keychain trust may work in Safari while Chrome and Firefox reject the issuer. Never bypass certificate warnings. Test from an unapproved network first. The private name should fail to resolve or connect. On an approved device the site should present a valid certificate and require sign-in.
5. Run the following owner invitation command interactively from the production shell. Enter the owner's email at the prompt. The command sends one email. Only server operators can provision owners. Never give a team member server access to use the portal.

```sh
elo_prod --profile admin exec admin-portal python -m admin_portal.access
```

6. Open the one-time link within 30 minutes, add the setup key to an authenticator app, choose a unique password of at least 14 characters and enter the current code. Only one admin session per member is active, for up to one hour. A code can be used once per 30-second interval. After enrolment use the base hostname. Check account totals, Umami availability and the source timestamp before approving requests.

### Operating the portal

- **Team access** lets the owner invite, change roles and revoke members. Revocation takes effect on the next request. Revoke and re-invite to replace lost credentials. Remove VPN access separately where applicable.
- **User records** requires explicit permission or ownership. Choose support or safety and search for a verified account by name, email or account ID. Only inspect relevant fields for a specific case. Views record the operator digest, account digest, purpose, section and timestamp. Searches do not log the query. Do not browse identifiable records for general product analysis. Use Overview instead.
- **Premium access** is owner-only. Filter verified accounts by plan and search by display name or email. Confirm the recipient and Singapore end date for a Free account, or revoke complimentary access from a Premium account. Active subscriptions stay under Stripe billing. Refresh after an error before retrying.
- **Email domains** in Premium access covers current and future verified addresses on an exact domain. Check the spelling carefully, especially for public email providers. Removing a rule preserves independent access. Revoking one account excludes it from the current rule. Adding the domain again after removal starts a new rule for everyone.
- **Premium requests** shows only submitted form matches. Choose **Grant Premium**, check the recipient and the inclusive Singapore end date, then confirm. Grants last at most 365 days. Active trials, Premium accounts, linked billing, duplicate matches, deleted responses and previously used submissions are blocked. The recipient sees Premium on session refresh. The owner can revoke a grant in Premium access.
- **Overview** loads current counts on demand and refreshes every five minutes while visible. Profile owns daily usage for 37 days, enough for 30 days of seven-day windows. The oldest windows can be incomplete during rollout. Time measures visible tabs and can include idle time or multiple windows. Anonymous Umami visitors cannot be used to backfill unique accounts. A reporting outage is shown separately.
- To disable the portal, remove VPN access and stop `admin-edge` and `admin-portal`. Clear the reporting token and recreate Profile to disable the private operations and account activity collection. Keep the database and certificate volumes intact.


### Private admin certificate

Use a publicly trusted certificate for the exact admin name. DNS validation publishes a TXT record and the hostname appears in certificate transparency logs. Keep the private DNS address and VPN restrictions in place. The admin edge still uses internal TLS on installations without a certificate snippet.

Run Certbot on the server. Follow its prompt to publish the TXT value at `_acme-challenge.admin.elocareers.com` and check it against the authoritative nameservers before continuing. Remove only the completed challenge value afterwards.

```sh
sudo certbot certonly --manual --preferred-challenges dns --cert-name admin.elocareers.com -d admin.elocareers.com
```

Install the chain and key into the private admin volume from the server shell. Keep both the key and the Caddy volume out of Git. Validate the configuration before restarting only the admin edge.

```sh
install_admin_certificate() {
  local source=/etc/letsencrypt/live/admin.elocareers.com
  local dest=/data/admin-tls
  local file
  elo_prod --profile admin exec -T admin-edge mkdir -p -m 700 "$dest" || return 1
  for file in fullchain.pem privkey.pem; do
    sudo cat "$source/$file" | elo_prod --profile admin exec -T admin-edge sh -c 'umask 077; cat > "$1"' sh "$dest/$file" || return 1
  done
  printf '%s\n' 'tls /data/admin-tls/fullchain.pem /data/admin-tls/privkey.pem' |
    elo_prod --profile admin exec -T admin-edge sh -c 'cat > /data/admin-tls/certificate.caddy' || return 1
  elo_prod --profile admin exec -T admin-edge caddy validate --config /etc/caddy/Caddyfile &&
    elo_prod --profile admin restart admin-edge
}
install_admin_certificate
```

From an approved device, check `curl -fsS https://admin.elocareers.com/ -o /dev/null` and the certificate expiry in the browser. Manual DNS issuance does **not** renew automatically. Schedule renewal at least 30 days before expiry. Repeat issuance with the new challenge, reinstall the files, restart and verify.
