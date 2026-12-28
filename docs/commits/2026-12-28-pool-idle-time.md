# A connection to PostgreSQL may stay idle for 5 minutes

## Summary

Issue [#195](https://github.com/SynArch-NL/Trilibre/issues/195), a request from a consumer. HD's pool closed a connection to PostgreSQL after 10 idle seconds, so the first request after a pause opened a new one, with a new TLS handshake. The consumer measured about 35 ms for that on reads of about 30 ms. The default of `DB_IDLE_TIMEOUT_MS` is now 5 minutes, as the owner decided on 2026-12-28.

## Changes included

- `DB_IDLE_TIMEOUT_MS` defaults to `300000` (`src/config/env.schema.ts`), and `.env.example` and the Docker stack set the same. Its minimum stays 1,000 milliseconds. A deployment that sets the variable keeps its value.
- The connection of `GET /health` is closed after 10 idle seconds, whatever the setting is, and replaced after a minute at the latest (`HEALTH_IDLE_TIMEOUT_MS` and `HEALTH_MAX_LIFETIME_SECONDS` in `src/infrastructure/db/database.service.ts`). `/health` reports the expiry of PostgreSQL's certificate from the last connection that HD opened, and a monitor that asks more often than every 10 seconds never leaves this one idle for that long. Until now a new connection for a request refreshed the date too, after any pause of 10 seconds; with 5 minutes that comes much later. Without the minute, `/health` could go on reporting the expiry of a certificate that has been renewed since, and the alert on it (`docs/operations/pki.md`, "Monitoring") would be a false one.
- `docs/api/api-layer.md` ("Limits on waiting"), the README and the decision index.

No route, answer or error of the API changes. PostgreSQL still sees at most `DB_POOL_MAX` + 1 connections per instance.

## Verification

- `tests/db/pool-rotation.spec.ts`: the idle time of the pool for requests, by default and with a value that is set, and the two limits of the connection of `/health`. The test fails when the setting is not used, when it reaches the connection of `/health`, and without the maximum age.
- Against a PostgreSQL 16, with the default settings: after a query and a `/health` query there were two connections in `pg_stat_activity`. After 12 idle seconds the connection of the query was still there and that of `/health` was gone, and the next query used the same connection again.
- Against the same PostgreSQL, a `/health` query every 2 seconds for 70 seconds: one connection for the first 60 seconds, then a new one, and none of the 35 queries failed.
- The full check of `AGENTS.md`.
- A review from three angles (correctness; security and operations; tests and documentation), and a second reviewer who tried to refute each finding. It led to the maximum age of the connection of `/health`, the case of a value that is set in the test, the sentence on `idle_session_timeout` and the remarks below.

## Remarks

- Idle sessions stay open in PostgreSQL for longer. Their maximum does not change, and a deployment has to allow for it already.
- A restart of PostgreSQL, its `idle_session_timeout` or a proxy that ends idle connections now meets more of them, and HD logs each one as an error of the pool. HD's TCP keepalive, after 10 seconds without traffic, prevents this only for a network device that drops silent connections.
- Not chosen: connections that never close (`0` stays refused, and the pool's `min` is not used). They would keep sessions that nobody uses.
- Seen and left, already so before this change: `DB_IDLE_TIMEOUT_MS` has no maximum, and above 2,147,483,647 milliseconds, 24 days, Node.js uses 1 millisecond instead.
