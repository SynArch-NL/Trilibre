# A connection to PostgreSQL may stay idle for 5 minutes

## Summary

Issue [#195](https://github.com/SynArch-NL/Trilibre/issues/195), a request from a consumer. HD's pool closed a connection to PostgreSQL after 10 idle seconds, so the first request after a pause opened a new one, with a new TLS handshake. The consumer measured about 35 ms for that on reads of about 30 ms. The default of `DB_IDLE_TIMEOUT_MS` is now 5 minutes.

The owner decided this on 2026-12-28; the assessment is on the issue.

## Changes included

- `DB_IDLE_TIMEOUT_MS` defaults to `300000` (`src/config/env.schema.ts`), and `.env.example` and the Docker stack set the same. Its minimum stays 1,000 milliseconds. A deployment that sets the variable keeps its value.
- The connection of `GET /health` is closed after 10 idle seconds, whatever the setting is (`HEALTH_IDLE_TIMEOUT_MS` in `src/infrastructure/db/database.service.ts`). `/health` reports the expiry of PostgreSQL's certificate from the last connection that HD opened. With 5 minutes, a monitor that asks more often than that would keep that one connection open, and `/health` would go on reporting the expiry of a certificate that has been renewed since.
- `docs/api/api-layer.md` ("Limits on waiting"), the README and the decision index.

No route, answer or error of the API changes. PostgreSQL still sees at most `DB_POOL_MAX` + 1 connections per instance.

## Verification

- `tests/db/pool-rotation.spec.ts`: the idle time of both pools.
- Against a PostgreSQL 16, with the default settings: after a query and a `/health` query there were two connections in `pg_stat_activity`. After 12 idle seconds the connection of the query was still there and that of `/health` was gone, and the next query used the same connection again.
