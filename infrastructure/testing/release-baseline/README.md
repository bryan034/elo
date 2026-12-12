# Hosting baseline

The 12 December 2026 rehearsal used [473f7bd9](https://github.com/bryan034/elo/commit/473f7bd974dbddca565bf0ffa4dc75c095f60ed7). This pins the application **before** hosting changes. The [comparison with the planning revision](https://github.com/bryan034/elo/compare/26fa23ee0150bea80fe931393319f3caacaa66e3...473f7bd974dbddca565bf0ffa4dc75c095f60ed7) includes expert application routes, new gateway limits and their smoke tests. The base Compose file, setup and testing guides and CI were unchanged.

| Offline check | Result |
| --- | --- |
| Locked npm install and frontend typecheck | Passed |
| Frontend unit tests | 1,351 passed in 104 files |
| [Gateway smoke](../gateway_browser_session_smoke.py) | Session and webhook forwarding, request limits and private routes passed against a synthetic upstream |
| Service suites | 4,235 passed, 1,102 skipped. Review collected zero tests as allowed by CI |
| Shared package | 265 passed, 7 skipped |
| Compose model | Project-scoped volumes, private database network and one loopback gateway port verified |

The run omitted `MONGODB_TEST_URI`. Skips include database integrations. The smoke used `nginx:alpine` and a Python stub. TLS, production readiness and live integrations require separate checks. During setup, npm flagged two development dependencies, `cross-spawn` (critical) and `minimatch` (low). The runtime-only npm audit reported zero findings.

## Replay

The original guest ran Ubuntu 24.04.5 x86_64, kernel 6.8.0-147-generic, Docker 29.10.2, Compose v5.8.1, Node 24.24.0, npm 11.21.3 and Python 3.12.3. Its four virtual CPUs and 8 GiB of memory included 4.5 GiB of file-backed memory after host memory pressure. Use these results for functional comparisons only.

[check.sh](check.sh) targets an already prepared disposable Linux guest. Keep a clean, detached copy of the pinned revision in `$HOME/baseline` with no private configuration. In that guest, prime the npm cache with `npm ci`, cache `nginx:alpine` and `python:3.12-slim`, and follow [the test setup](../../../docs/testing.md) with a separate environment in `$HOME/venvs/<service>` (for example `$HOME/venvs/career`). Cache Career's `o200k_harmony` tokenizer in `$HOME/tokenizer`. Disconnect external networking before running the script from this checkout.

```sh
env -i HOME="$HOME" USER="$USER" LANG=C.UTF-8 PATH=/usr/local/bin:/usr/bin:/bin \
  bash infrastructure/testing/release-baseline/check.sh All
```

Use `Check` for npm, frontend and gateway checks or `Python` for the service and shared suites. Both verify the pinned tree, tokenizer and isolated Compose configuration. No application databases start.

On the original Windows host, [step1.ps1](step1.ps1) reuses the dedicated Docker Desktop VM and disk. It checks the runner label and network isolation, starts Docker Desktop if needed, loads Intel KVM in its WSL session if absent and shuts down the guest after a run it started. The VM disk and keys stay outside Git. This wrapper does not provision a guest on a new machine.

```powershell
.\infrastructure\testing\release-baseline\step1.ps1 -Action Status
.\infrastructure\testing\release-baseline\step1.ps1 -Action Check
```
