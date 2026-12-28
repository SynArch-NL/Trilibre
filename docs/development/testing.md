# Tests and the database

How the tests of HD work, for whoever writes or runs one. The commands are in the [README, "Development"](../../README.md#development), with a disposable PostgreSQL for them; the rules for a change are in [AGENTS.md](../../AGENTS.md) and [Rules and checks](rules-and-checks.md).

## Kinds of tests

- `*.spec.ts` are unit tests with mocked executors.
- `*.e2e-spec.ts` need a real PostgreSQL. `tests/onedb-test-db.ts` is the shared DB bootstrap helper, and `tests/test-app.helper.ts` starts HD's application on it for the e2e suites (`startTestApp`; `startTestApps` for a suite that runs two instances). A suite sets its own settings in `process.env` before the call. The triples they send are built with `tests/triple-terms.helper.ts`, and the audit lines a test reads come from `tests/auth/audit-lines.helper.ts`.
- An e2e suite that needs PostgreSQL fails when it is unreachable (`ensureOneDbTestDatabase` in `beforeAll`); only `tests/health.e2e-spec.ts` runs without it.
- Vitest runs one file at a time (`fileParallelism: false`, `maxWorkers: 1` in `vitest.config.mts`) because all suites share one database; each file gets a fork of its own, so a module mock stays within its file.

## The test database

**The suites empty the tables.** The DB-backed suites create the database if it is missing, apply `sql/OneDB Postgres.sql`, and **TRUNCATE the OneDB tables** (all but the datatype catalog `dataTypes`): most before each test, some once per file, one also after the file. The bootstrap creates the roles `onedb_owner` and `onedb_api` and hands the database and its tables to `onedb_owner`, so the suites need a superuser and a disposable PostgreSQL. Without `DB_*` they use `onedb_schema_test_codex` as `postgres`/`postgres` on `127.0.0.1:5432`.

**The guard.** The tests do not load `.env` (it holds the settings of `npm run dev`); set `DB_*` in the shell. The test database guard (`assertDisposableTestDatabase` in `tests/onedb-test-db.ts`) refuses every database but `onedb_schema_test_codex`, unless `TEST_DB_DISPOSABLE` names it: in `ensureOneDbTestDatabase` before the first connection, and on the connection itself (`current_database()`) before the schema is applied and before the tables are emptied. A suite that opens a connection of its own for destructive statements checks it with `assertDisposableTestConnection`, as `tests/onedb-roles.e2e-spec.ts` does. `TEST_DB_DISPOSABLE` is a test variable, not HD configuration, so it is not in `env.schema.ts` or `.env.example`.

**The roles.** The suites log in as a superuser, and `ensureOneDbTestDatabase` applies the schema and the role files and then makes `onedb_api` the current role of every later connection (`PGOPTIONS`), as HD is in a stack; `ensureOneDbTestSchema` fails when the application is not that role. A test's own statement that needs more goes through `asRole`: `onedb_owner` for DDL and the schema file, and for a stored value that only an older HD or SQL outside the API could have written, `none` for what only the superuser may do. What other sessions run (`pg_stat_activity`) is hidden from `onedb_api`: a test reads that through `connectAsSuperuser()`. Any other client of its own that must be the superuser passes `options: '-c role=none'`.

## Certificates, TLS and authentication

- Four spec files create test certificates with the `openssl` command, through `tests/test-certificates.helper.ts`, which `scripts/smoke-tls.ts` uses too: `tests/tls/mtls.spec.ts`, `tests/tls/tls-context.spec.ts`, `tests/db/pool-rotation.spec.ts` and `tests/db/pg-ssl-options.spec.ts`.
- The suites connect without TLS (`DB_SSL_MODE=disable`, set by `configureTestAuthEnv` unless `DB_SSL_MODE` is set), because HD's default is `verify-full`, which needs a CA.
- The suites run with `TLS_MODE=off` and an all-scope test client (`tests/auth/test-client.helper.ts`), set by `configureOneDbTestEnv()` whatever the environment says; `startTestApp` sends the client's bearer through `authenticateAsTestClient(app)` unless the suite sends its own credentials (`authenticate: false`).
- A test that calls `TripleService` directly to write shapes runs it in `runAsSystem(...)`: without a request client the `shapes:write` check fails closed.

## The certificate sidecar

`tests/certificate-sidecar.spec.ts` runs `scripts/pki/issue-and-renew.sh` with a stand-in for `step`, to test how it ends. It runs it with `sh`, and with BusyBox's shell too, which the image of the sidecar has, where the `busybox` command is there. It is skipped on Windows. Everything else of the script runs only in the Docker stack (`npm run smoke:renewal`, and the start of the stack itself).

## The configuration in a test

- A unit test that builds HD's configuration takes it from `testConfig()` or `TEST_ENV` (`tests/test-config.helper.ts`), which holds `DB_SSL_MODE: 'disable'`, `TLS_MODE: 'off'`, `AUTH_DISABLED: 'true'` and `NODE_ENV: 'test'`: without `NODE_ENV` HD runs as production and refuses the other three ([ADR 0011](../architecture/adr-0011-fail-closed-without-node-env.md)).
- A test of the configuration itself (`tests/auth/auth-config.spec.ts`, `tests/db/pg-ssl-options.spec.ts`, `tests/config-module.spec.ts`, `tests/development-env.spec.ts`) builds its own and passes `NODE_ENV: 'test'`, `TLS_MODE: 'off'` and `DB_SSL_MODE: 'disable'` for what it does not test.
- For the suites' own environment Vitest sets `NODE_ENV=test` when the shell sets none; a shell with `NODE_ENV=production` makes them fail.
