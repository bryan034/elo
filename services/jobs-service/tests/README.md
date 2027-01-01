# Jobs tests

Tests use synthetic listings and adapters; none calls a live provider or reads environment files. Tests using the `database` fixture run on `mongomock` and also on real MongoDB when `MONGODB_TEST_URI` points to a disposable server. Each run creates and drops a uniquely named database.

```sh
python -m pip install -e ../../packages/elo-shared -e '.[test]'
python -m pytest
MONGODB_TEST_URI=mongodb://localhost:27017 python -m pytest
```

| File | Covers |
|---|---|
| `test_api.py` | Authentication, keyword and job filters, paging, owner isolation, version conflicts, pasted link safety, status history and private admin projections using synthetic catalogue data |
| `test_recommended_pages.py` | Live search with synthetic responses, stable posting windows across pages, equal timestamps and rejected stale or mismatched cursors |
| `test_keyword_relevance.py` | Live keyword matching and ranking with synthetic listings, experience words, partial title matches and paging |
| `test_capacity.py` | Shared last tracker slot for listings and pasted links |
| `test_contract.py` | Full production and enabled development OpenAPI snapshots |
| `test_application_pilot.py` | Two independent server gates, ownership, session revocation, original CV validation, exact review and confirmation, concurrent attempts, interrupted persistence, receipts, local refusals, duplicate protection, tracker consistency, reset and deletion |
| `test_greenhouse_applications.py` | Offline Job Board API form parsing, wire format, unsupported question fallback, document checks and conservative acknowledgement handling |

## Additional regression scenarios

- Check job type and work arrangement rules, text cleaning, excerpts, search terms, dates, link safety and external search links.
- For live search, verify fresh reads, sharing of overlapping requests, concurrency bounds, failure recovery, filtering and paging. Check that reads never write catalogue entries or change saved applications.
- For legacy catalogue compatibility, check provider mapping, Singapore scope, closing rules, outages and backoff, leases, registry validation and removal.
