# Roadmap tests

Run this service separately with its pinned dependencies and `packages/elo-shared` installed (or on `PYTHONPATH`). Tests use synthetic model and source adapters, synthetic accounts and explicit in-memory stores.

The shared runtime also has disposable MongoDB CAS/lease/result tests. `infrastructure/testing/planner-smoke.py` exercises real cross-service HTTP and MongoDB restart persistence with synthetic sources/models. Frontend unit/browser coverage lives with the Roadmap feature. See [testing guidance](../../../docs/testing.md#assessment-and-roadmap-adviser). No tests read environment files or call a live provider.

## Fixtures and current tests

`planner_fixtures.py` holds the synthetic timed-roadmap scenario. Its `settings()` blacks out the 09:00–23:00 extra time around the study blocks unless `extra_time=True`. The default `closing_plan()` is the synthetic Assessment plan whose derived gap is `gap()`.

`test_planner_flow.py` exercises configuration, automatic outline activation, first-week planning, week revisions and stale-write handling. `test_generation_evaluation.py` checks Evaluation status before generation and freshness at publication. `test_outline.py` covers dependency cycles, overloaded milestones, revisions and versioned preview edits and acceptance. The smoke script also checks removal of retired settings on real MongoDB.

`test_contract.py` compares the published contracts with the running models, checks the operation response used for polling and rejects untyped objects in a saved roadmap except the Assessment snapshot.

`test_editable_tasks.py` covers owner-scoped mutations, retries, stale versions and requirement links, unscheduled work, readiness, history, removal and overlap warnings. `test_sessions.py` covers free time, backlog proposals, blackout and batch-move conflicts, skips and split reservations. `test_replan_and_carry.py` checks the week chosen for revision and carried prerequisites. `test_calendar_connections.py` covers Google consent, iCloud feeds, busy intervals and session sync.

`test_dashboard_source.py` verifies a passive read without launching pending work or migrating data, and preserves the accepted pace baseline through task edits and progress.

## Additional regression scenarios

- Check runway arithmetic, selected days, reduced availability per period, capacity search, milestone bounds, permitted requirement references and effort conservation. Study blocks should fill before extra time. Never offer or place work inside a blackout.
- Check stable session IDs after skips, saved reservations across revisions, multi-segment tasks, completion and reopening, bounded overlap processing and pace baselines after revisions and retries.
- Exercise the real model client and OpenAI SDK with a mock transport. Verify gaps from closing plans, weekly brief validation, waiting for Assessment, first-week planning on workspace reads and the week agent's handoff.
- Check chat retries, quotas, saved state after restart, read-only earlier plans and startup cleanup of retired settings with a fake collection. For older previews, bind accept and discard retries to their original action and reject ambiguous receipts.
- During code review, look for branching on error text, permissive defaults for gate fields, `hasattr` shape checks, duplicated session-ID derivation, missing response models and untyped schema objects.
