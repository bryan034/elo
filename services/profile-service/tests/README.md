# Profile tests

API and snapshot tests use pytest. MongoDB integration requires MONGODB_TEST_URI pointing at a disposable instance. See the [application testing guide](../../../docs/testing.md) for commands and fixture boundaries.

`test_capabilities.py` exercises the actual account declaration repository with an
isolated memory collection and optional disposable MongoDB. It checks before-CV
entry, preserved account fields, explicit CV attachment with a supplied match,
manual provenance, limits, owner checks, no-op revisions, replay and withdrawal.
`test_skills_profile.py` covers concurrent declarations and acknowledgement loss.
These synthetic tests do not establish live model quality or J/G analysis integration.

## Additional regression scenarios

For changes to CV matching, verify authentication at the service boundary, stale
or removed CV matches, redirect rejection and safe errors. Check same-name
attach/distinct choices, concurrent saves, restart after a lost response and storage
failure.

For attachment reconciliation, check matches from projects, work and education,
rejection of team/observed/denied source links despite independent support elsewhere,
fingerprint validation, explicit detach/refresh history, unknown old fingerprints,
semantic no-op revisions, ownership, stale source/version failures and concurrent
or lost-response retries. Verify that unrelated Profile fields and manual statements
survive these operations in memory and on disposable MongoDB.
