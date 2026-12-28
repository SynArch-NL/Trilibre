# A read answers 503 when PostgreSQL ends its connection

## Summary

Issue [#346](https://github.com/SynArch-NL/Trilibre/issues/346). When PostgreSQL ended the session of a running read, at a restart or by `pg_terminate_backend`, the read answered `500` `Database query failed`: a fault of HD, where the database was only away for a moment. It now answers `503` `Database connection lost`, as a transaction already did. The owner agreed to this change of the contract on 2026-12-28.

PostgreSQL ends a session in two steps: it answers the running statement with an error, SQLSTATE `57P01`, and then closes the connection. `DatabaseService.query()` had a branch for a lost connection, but it went by the `'error'` event of node-postgres alone, which follows the close. The statement had failed by then, and `query()` had answered `500`. In a transaction the `ROLLBACK` that follows waits for the close, so it answered `503`.

## Changes included

- `DatabaseService.query()` also answers `503` on an SQLSTATE of class `57P`, with which PostgreSQL ends a session: a shutdown or an operator, a crash, a dropped database, `idle_session_timeout`. Any other error of a statement stays a `500`, and the log line keeps the SQLSTATE and the statement.
- `docs/api/api-layer.md` ("Error handling"), the README, `docs/development/code-structure.md` and the decision index name a read beside a transaction.

The OpenAPI document does not change: its `503` already names the lost connection for every route that uses the database. No known consumer treats this `500` and `503` differently.

## Verification

- `tests/db/connection-loss.e2e-spec.ts`, against PostgreSQL: the session of a running read and of a transaction is ended five times each, and `GET /triples` once, over HTTP. Each answers `503` `Database connection lost`, and the next one succeeds. Without the change, the two reads answer `500`.
- `tests/db/connection-loss.spec.ts`, with a stand-in client: the error before the end of the connection for `57P01`, `57P02` and `57P05`, the end before the error, and a statement that PostgreSQL refuses, which stays a `500`.
