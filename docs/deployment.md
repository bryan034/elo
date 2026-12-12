# Invite-only pilot deployment

This runbook covers one Linux host with Caddy, Docker Compose and a **fresh** MongoDB deployment. Keep the site local until the operator approves a public launch. The [recorded baseline](../infrastructure/testing/release-baseline/README.md) predates these controls.

## First boot

1. Use an empty, isolated host or VM. Install Git, Python 3.12, Docker Engine with Compose v2 or later, Caddy, [age](https://github.com/FiloSottile/age) and systemd. Use a dedicated operator account with access to the Docker daemon. Treat that account as privileged. The example units assume `elo` owns the checkout at `/opt/elo` and can write `/var/lib/elo`.
2. Check out a reviewed commit. Use the [public template](../infrastructure/docker/.env.example) to prepare the **one** private `infrastructure/docker/.env` on the host with mode 0600. Never source this file as shell code. Keep it out of Git, CI output, support messages and backups of the application databases. Store its recovery copy separately. Use a unique project name such as `elo-beta`. Keep [existing data](setup.md#mongodb-image-compatibility) separate.
3. Configure the settings below. Give Caddy only its four host settings from the same configuration. Run Caddy as an unprivileged host service with a persistent data directory. Use the [Caddyfile](../infrastructure/caddy/Caddyfile), validate its configuration and restart that service when its configuration changes. Do not expose Docker, MongoDB, app ports or NGINX publicly. For an eventual new VPS, allow SSH only from the agreed administrator address until a separate cutover decision.
4. Run from the repository root. Set `REV` to the full approved Git commit ID. A validation failure stops the deployment and reports setting names.

```sh
ELO_RELEASE="$REV" sh infrastructure/deployment/validate.sh \
  --env-file infrastructure/docker/.env -p elo-beta
sh infrastructure/deployment/deploy.sh -p elo-beta --revision "$REV"
sh infrastructure/deployment/backup.sh -p elo-beta
sh infrastructure/deployment/healthcheck.sh -p elo-beta
```

| Settings | Pilot policy |
| --- | --- |
| `APP_ENV`, `AUTH_MODE`, `INVITE_ONLY`, `ALLOWED_TESTER_EMAILS` | Use `production`, `email`, `true` and a private comma-separated list. Profile normalizes each address. A separate work mailbox used for expert verification must also be allowed. |
| `OTP_HASH_SECRET` and eight MongoDB passwords | Keep one stable random OTP secret of at least 32 characters. Use independent URL-safe passwords of at least 24 characters for the administrator and each database owner. Generate a new value each time, e.g. with `openssl rand -hex 32`. |
| `SMTP_*` | Authenticated STARTTLS or TLS, a verified sender and trusted CA bundle. The rehearsal uses a separate TLS test inbox with its CA mounted read-only via `SMTP_CA_FILE`. |
| `ELO_SITE_URL`, `CADDY_BIND`, `CADDY_TLS`, `GATEWAY_PORT` | Start with `https://localhost:8443`, `127.0.0.1`, `internal` and an available loopback port. Trust the Caddy local root only in rehearsal clients via `SSL_CERT_FILE`. Use the same values in the Caddy service. The [gateway guide](../infrastructure/gateway/README.md) describes the trust boundary. |
| AI and payments | Set `AI_ENABLED=false`, `OPPORTUNITY_ENABLED=false`, `CV_DECISIONS_MODE=off`. Leave Google, Stripe, shared and service-specific model, research and Decisions credentials blank. Keep HTTP model overrides off. |
| Roadmap | Leave `ROADMAP_CALENDAR_KEY`, `ROADMAP_GOOGLE_CLIENT_SECRET` and `ROADMAP_DECISIONS_API_KEY` blank. The overlay clears the OAuth redirect and Decisions settings. The calendar still supports local file downloads. Google and Apple sync are disabled. |
| Operations | Set absolute `ELO_STATE_DIR` outside Git, a separate off-host mount at `ELO_BACKUP_DIR`, a public age recipient, retention days and an approved HTTPS alert destination. Use a loopback receiver during tests. |

The [production overlay](../infrastructure/docker/compose.production.yaml) isolates the four model services on internal networks. They cannot reach public model or job-import endpoints. Profile and Jobs have separate outbound networks for SMTP and job boards. **Paid AI stays blocked.** A live AI release requires an agreed budget, provider-side hard cap or conservative cost reservations, atomic user and service daily shares, concurrency bounds, timeout handling and race, retry and restart tests for all provider paths, including background work. No paid capacity has been allocated.

## Updates and rollback

[Deploy](../infrastructure/deployment/deploy.sh) exports the exact Git object to private state, validates both Compose layers, builds application images serially before switching, waits for readiness, reloads NGINX and probes the HTTPS site and auth configuration. It preserves the previous application images and records the release IDs in `ELO_STATE_DIR/<project>/release.json`. The original MongoDB volume and image must still match. Keep release directories while their containers use bind mounts. Never remove old volumes, prune rollback images or change databases as part of an application update.

After editing the pilot list, redeploy the same release to recreate Profile. Check that a removed tester cannot use an existing session or sign in again. A rejected session is revoked when presented. Removing access does not delete an account. Keep the original OTP secret and credentials.

Use a fresh installation for this pilot. Roadmap startup removes retired planning settings and legacy Apple password connections. An application rollback cannot restore records changed at startup. Before reusing any existing data, test the migration and recovery on a separate copy. Backup waits for active calendar edits as well as queued planning work.

If readiness fails, stop the rollout. Check resource limits, service health, SMTP trust, Caddy and the selected release. After a failed application switch the tool attempts to return to the recorded good release. Verify recovery before inviting anyone. For manual rollback use the recorded previous revision with compatible data.

```sh
sh infrastructure/deployment/deploy.sh -p elo-beta --rollback --revision "$PREVIOUS"
sh infrastructure/deployment/healthcheck.sh -p elo-beta
```

A failed first boot can be retried with its recorded pending revision and volume. Investigate unrecorded resources or changed volume identities separately. A database migration requires a separate backup, restore test, compatibility decision and recovery plan.

## Monitoring and recovery

The operator owns the alerts, recovery key, access list and tester support. Use [the service template](../infrastructure/deployment/elo-operations@.service) with [daily backup](../infrastructure/deployment/elo-backup.timer) and [five-minute health](../infrastructure/deployment/elo-healthcheck.timer) timers. Review project, user and paths before installing on a host. For an internal Caddy issuer, export the **public** CA certificate to a path readable by the operator and set `Environment=SSL_CERT_FILE=/path/to/caddy-root.crt` under `[Service]` in a unit drop-in. Use a combined trust bundle if the alert receiver uses a different CA.

After a successful manual backup and alert test, install all three units in `/etc/systemd/system`, run `systemctl daemon-reload` and `systemctl enable --now elo-backup.timer elo-healthcheck.timer`. Check the next run with `systemctl list-timers 'elo-*'`. The backup time is 02:00 Singapore time. Keep the recovery identity off the host. Keep copies on separate failure domains and check missed timers externally.

[Health checks](../infrastructure/deployment/healthcheck.sh) require a working HTTPS site, email-only auth with development tools off, healthy containers, no unexpected restarts, at least 512 MiB available memory, at least 5 GiB and 10% free disk and a complete backup at most 26 hours old. The webhook receives only an application name and a failure category. A silent or failing monitor is itself a reason to pause the pilot.

The [backup](../infrastructure/deployment/backup.sh) takes a maintenance lock, verifies the mounted database, stops ingress, waits for two idle scans of persistent worker queues and gracefully stops the API writers. Expect a brief interruption. A busy queue after two minutes, an unavailable probe or a killed writer cancels the backup and triggers a restart of the application. Investigate unfinished jobs before retrying. Some interrupted operations resume when the owner reopens the workspace.

The script streams each [database dump](https://www.mongodb.com/docs/database-tools/mongodump/) directly through age. The seven encrypted archives include temporary CV originals in `elo_ingestion.cv_originals`. It resumes the application, verifies the encrypted copy on the external mount and publishes the set under `<mount>/<project>/<snapshot>`. Keep seven days by default. Pruning is limited to older complete sets in that project after a successful copy. Protect the external storage against modification and loss. Snapshots of the VPS alone do not establish recoverability.

For recovery, use a trusted snapshot, its matching release and a **new** `elo-restore-*` project. Use a separate host checkout and operator configuration with a different loopback HTTPS listener and gateway port, the original OTP secret and fresh database credentials. Keep real SMTP delivery disabled during recovery by using an authenticated test sink. Mount the age identity temporarily with mode 0600 outside Git. Keep access limited to the recovery operator.

```sh
sh infrastructure/deployment/restore.sh -p elo-restore-drill --revision "$REV" \
  --snapshot "$SNAPSHOT" --identity "$IDENTITY"
```

[Restore](../infrastructure/deployment/restore.sh) checks every archive before creating application resources, initializes scoped users, then [restores only application namespaces](https://www.mongodb.com/docs/database-tools/mongorestore/). A corrupt archive or an existing target must stop the operation. If a later step fails, keep the failed project isolated for diagnosis. Verify both owners' sessions, stored CV evidence, unexpired original bytes and career goals, then test cross-account denial before considering any cutover. Remove the recovery identity from the host.

## Local rehearsal

Use a clean Linux process and an isolated project with explicit synthetic inputs. Pass `--env-file /dev/null` to every operational command during automated checks. A Git tree ID is accepted only in this mode to exercise uncommitted work. Keep an export of that tree and its ID together. No developer configuration is required.

- Run `python3.12 infrastructure/testing/test_production_config.py` with OpenSSL and the Compose CLI installed. The test generates a temporary CA certificate and discards the private key. It works without a Docker daemon or host CA bundle.
- Run `python3.12 infrastructure/testing/test_deployment.py`, `python3.12 infrastructure/testing/test_drain.py`, `python3.12 infrastructure/testing/mongodb_smoke.py` and `python3.12 infrastructure/testing/gateway_browser_session_smoke.py --https`.
- Run the [CI integration fixtures](testing.md) separately with development settings, Mailpit, synthetic models and no Gmail secrets. Set `ELO_TEST_COMPOSE_PROJECT` to the isolated project when it differs from the CI name.
- Use **only** the base and production layers for the HTTPS drill. Run a private Mailpit server on `<project>_smtp` with mandatory authenticated STARTTLS, a matching hostname certificate and a loopback-only API. Keep the test provider networks disconnected from the Internet.
- Run [the pilot client](../infrastructure/testing/pilot_smoke.py) with the Profile virtual environment, a private state path outside Git and the local Caddy root in `SSL_CERT_FILE`. Use `seed` on `elo-rehearsal-*`, `check` after recreating a service, restarting, rolling back and restoring, and `revoked` with tester B removed. This synthetic-only client uses service-local fixtures for structured CV evidence and a goal after checking the model-disabled upload path. It never enables a development route. Use [the Chromium check](../infrastructure/testing/controlled_browser_smoke.py) on the same project. A safe fallback still counts as a blocked browser import.
- Simulate a failed check with a local alert receiver. Check encrypted backup, corruption refusal and successful isolated restore. Record the exact tested tree, resource peaks, failures and remaining gaps outside Git. The test environment cannot verify public DNS, end-user mail delivery or VPS performance.

## Draft tester notice

You’re invited to try elo’s account, CV and planning screens and report confusing or broken steps. Use a made-up CV and fictional work or education details. Keep genuine contact details out of uploads. Paid model features are disabled, so this pilot sends no CVs or goals to OpenAI or OpenRouter. Your invitation address is used for access and sign-in. We plan to delete pilot records when the test closes or earlier on request, with encrypted backups expiring after seven days. Reply privately to the person who invited you for help, removal or deletion. The operator must confirm the closing date, support route and retention policy before sending invitations.
