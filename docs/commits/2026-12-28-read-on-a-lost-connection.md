# A read answers 503 when PostgreSQL ends its connection

## Summary

Issue [#346](https://github.com/SynArch-NL/Trilibre/issues/346). When PostgreSQL ended the session of a running read, at a restart or by `pg_terminate_backend`, the read answered `500` `Database query failed`: a fault of HD, where the database was only away for a moment. It now answers `503` `Database connection lost`, as a transaction already did. The owner agreed to this change of the contract on 2026-12-28.

PostgreSQL ends a session in two steps: it answers the running statement with an error, SQLSTATE `57P01`, and then closes the connection. `DatabaseService.query()` had a branch for a lost connection, but it went by the `'error'` event of node-postgres alone, which follows the close. The statement had failed by then, and `query()` had answered `500`. In a transaction the `ROLLBACK` that follows waits for the close, so it answered `503`. One case failed there too: when PostgreSQL ends a parallel worker of a statement, as a shutdown does, the statement fails with `57P01` while its session is still there, and no close follows.

## Changes included

- `DatabaseService.query()` and `transaction()` also answer `503` on an SQLSTATE of class `57P`, with which PostgreSQL ends a session, such as a shutdown, `pg_terminate_backend` or `idle_session_timeout`. Other errors of a statement answer as before: `57014` and `55P03` a `503` with a code, the rest a `500`. The log line keeps the SQLSTATE and the statement.
- `docs/api/api-layer.md` ("Error handling"), the README, `docs/development/code-structure.md` and the decision index name a read beside a transaction.

The OpenAPI document does not change: its `503` already names the lost connection for every route that uses the database. No known consumer treats this `500` and `503` differently.

## Verification

- `tests/db/connection-loss.e2e-spec.ts`, against PostgreSQL: the session of a running read and of a transaction is ended five times each, and `GET /triples` once, over HTTP. A parallel worker of a statement in a transaction is ended once. Each answers `503` `Database connection lost`, and the next one succeeds. Without the change, the two reads and the statement with the worker answer `500`.
- `tests/db/connection-loss.spec.ts`, with a stand-in client: the error before the end of the connection for `57P01` and `57P05`, the end before the error, a transaction whose session stays after `57P01`, and a statement that PostgreSQL refuses, which stays a `500`.
- The full check of `AGENTS.md`.
- A review from three angles (correctness; security, operations and the contract; tests and documentation), and a second reviewer who tried to refute each finding: no finding above P3. It led to the superuser connections, the marker in the statement and the setup outside the test's time limit in the end-to-end test, a stand-in case less (PostgreSQL reports a crash as a notice, not as an error), the sentence on the other errors above and the remarks below. The external review found the parallel worker of a transaction, which had answered `500`.

## Remarks

- When PostgreSQL ends only a parallel worker, the session itself could go on. HD still answers `503`, and the pool drops the connection: it comes with a shutdown or an operator's action, and the same request can succeed.
- PostgreSQL 17 can end a session with `25P04` (`transaction_timeout`), which is not in the class. HD is tested on PostgreSQL 16, which has no such setting; a move to 17 adds it. The severity of the error, `FATAL`, was not used instead: node-postgres has only the field that PostgreSQL translates.
- Seen and left, already so before this change: when PostgreSQL ends a session between its start and HD's first statement on it, and both messages arrive together, node-postgres emits the error before HD listens and the process ends; a supervisor starts it again.
