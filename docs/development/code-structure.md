# Code structure

How the code of HD works today, for whoever changes it: the storage model, the layers, the validation, authentication and TLS, and the settings of the compiler and the packages. The rules for a change are in [AGENTS.md](../../AGENTS.md) and [Rules and checks](rules-and-checks.md); this document describes, and a pull request that changes what it says changes it too. What a client sees is in the [API layer](../api/api-layer.md), what belongs in the core in [core API boundaries](../architecture/core-api-boundaries.md), and why something is as it is in the [decision index](../architecture/README.md).

## Storage model

[Core API boundaries](../architecture/core-api-boundaries.md#onedb-schema-objects-in-use) lists the tables, how a value refers to its table and which constraint keeps it unique; [ADR 0002](../architecture/adr-0002-one-table-per-rdf-term-kind.md) decides which table holds which RDF term, and the [API layer](../api/api-layer.md#datatypes-and-their-tables) gives the table of each datatype.

- **The schema file.** The stack's `schema` service applies `sql/OneDB Postgres.sql` again whenever the stack starts (the Docker init scripts run only on an empty volume), and the test bootstrap applies it to the existing test database, so schema changes in it must be idempotent migrations. A schema change goes into that file, which runs as the owner, `onedb_owner`. A conversion that every database in use has had is removed from it again (#155): it refuses a database from before ADR 0002, whose `dataTypes` catalog does not have `dtIri` as row 14.
- **Values.** Each literal or IRI is stored once in its `dt*` table and deduplicated: a lookup for reuse, then an insert that leaves a stored row alone. `valueList.valueId` can't have a foreign key, so read paths check integrity at runtime.
- **Term kinds.** The table that holds a value decides its term kind and datatype (`inferRdfSemanticsFromStoredValue`). The storage of the datatypes (`one-db-value.tables.ts`) describes a qualified table, `dtTypedLiteral` or `dtLangString`, with a `qualifier` (column, lookup table, read field), and `OneDbValueRepository` handles the lookup table, the unique index on `(qualifier, md5(value))` and the reads.
- **Bulk SQL** passes lists as one array parameter each (`unnest($1::…[]) WITH ORDINALITY`, `= ANY($1::bigint[])`).
- **HD's role.** HD connects as `onedb_api`, which reads rows, adds rows and deletes triples, and nothing else ([ADR 0008](../architecture/adr-0008-values-are-erased-by-the-database-owner.md), `sql/OneDB API Role.sql`): it inserts with `ON CONFLICT DO NOTHING` and reads the id of a stored row with a second statement, and never updates a row. A value stays after its last triple is deleted; the database owner erases it ([Erasing a stored value](../operations/erasing-values.md)). `onedb_owner` owns the database and applies the schema file (`sql/OneDB Owner Role.sql`, the stack's `schema` step).
- **Transactions.** The executor of `DatabaseService.transaction()` is one pooled client, which runs one query at a time: pg queues an overlapping query, deprecates that, and pg 9 will refuse it. Parallel reads are fine on the pool, outside a transaction.

## Layers

### `src/api`

Controllers, class-validator DTOs (in `*.contracts.ts`) and request mappers. The mappers normalize the two input styles, legacy `{type, value}` and RDF `{term}` / `{termType, datatype}`, into an internal `TripleCreateInput` (`triple-rdf-term-parser.ts`), and parse every literal, of each style, of a query filter and of a legacy JSON shape's `sh:in`, with its row of the datatype registry (`parseLiteralValue`, `src/domain/datatypes/literal-datatypes.ts`). The class-validator decorators and transforms of HD's own that the DTOs use are in `src/validation`.

### `src/infrastructure/onedb-values`

The storage of each datatype (`one-db-value.tables.ts`: the `dataTypeId`, `dt*` table and column type of each row of the registry, keyed by its prefixed name, and of the IRIs, typed literals and language-tagged literals beside them), the typed-value mapping that derives from it (`one-db-value.mapping.ts`: `ONE_DB_VALUE_MAPPINGS`, and `resolveOneDbWriteMapping`, which looks a parsed value's table up by its `type` and converts the value by the column's type) plus the storage, lookup and read services.

The mapping trusts its input (`ValueStorageInput`, whose union derives from the registry): it checks no lexical form or range again (#140), so a value reaches it only through the registry's parse, as `TripleService` and the validator's lookups (`literalStorageInput` in `core-dataset.ts`) pass it.

### `src/infrastructure/onedb-triples`

`TripleService` holds the write and read orchestration (single, batch `all-or-nothing`/`best-effort`, the exact-replace `mutateTriples`). `TripleRepository` holds the SQL. An all-or-nothing batch and a transaction write their values and triples with the same statements, whose number does not grow with the triples; a best-effort batch writes each item in a transaction of its own.

This orchestration lives in infrastructure, and stays there (#143): it runs the database's transactions and the validator, and the rules of the layers hold with it there; `src/application/services` only holds health.

`triple.types.ts` here holds the types of the reads, the batches and the filters; the model of a triple and its values as HD writes them (`TripleCreateInput`, `TripleValueInput`) is in `src/domain/triples/triple-values.ts`.

### `src/infrastructure/db`

`DatabaseService` answers its limits with 503 and a `code`: no pooled connection in time or PostgreSQL unreachable (`DatabaseUnavailable`), the lock wait (`LockTimeout`), `statement_timeout` (`StatementTimeout`). A reply that does not come within `DB_STATEMENT_TIMEOUT_MS` plus five seconds ends the connection, and answers 503 without a `code`. `GET /health` uses a pool of one connection of its own, with the same reply limit.

`DatabaseService.transaction()` passes `HttpException`s through, answers the domain's `InvalidValueError` with `400`, and wraps any other error as a 500; when the transaction's connection was lost, it answers 503 `Database connection lost` for anything but a 4xx, and so does `query()`, also when HD ended its connection after the reply limit. Both go by the end of the connection and by the SQLSTATE (class `57P`): PostgreSQL ends a session by answering the running statement with an error and closing the connection after, so node-postgres has often not reported the end yet, and when it ends only a parallel worker of the statement, no end follows. Query errors carry the SQLSTATE in `code` (`extractSqlState` in `sql-state.util.ts`).

TLS to PostgreSQL (`DB_SSL_MODE`, `DB_SSL_CA`, `DB_SSL_CERT`, `DB_SSL_KEY`) is mapped in `src/infrastructure/db/pg-ssl-options.ts`, which `DatabaseService`, `scripts/seed.ts` and the test bootstrap all use. `DatabaseService` replaces its pool when the client certificate is renewed and keeps a replaced pool until the work running on it is done, which is why database work goes through `query()` and `transaction()`.

### `src/domain`

The model of a triple and its values (`triples/triple-values.ts`), the registry of the literal datatypes (`datatypes/literal-datatypes.ts`: one row per literal datatype that the API takes, with its legacy names, prefixed name and IRI, its parse of an XSD lexical form and of a legacy JSON value, and its canonical form, `xsd:anyURI` among them as a typed literal without a legacy name; IRIs and `rdf:langString` beside them), the lexical forms of those datatypes, each declared once (`datatypes/lexical-patterns.ts`), and the RDF/XSD lexical and datatype helpers, without Nest or SQL.

It knows the formats of the storage that its checks share: HD's limits on the digits of `xsd:integer` and `xsd:decimal`, which are those of PostgreSQL's `numeric` (`lexical/integer-ranges.ts`), and the text forms of PostgreSQL's date and time types (`lexical/date-time.ts`). It refuses a value with `InvalidValueError`, which HD answers as `400` (`asHttpError`; standing decisions, ["The domain refuses a value with its own error"](../architecture/standing-decisions.md#the-domain-refuses-a-value-with-its-own-error)). Which table holds which term kind is storage: `inferRdfSemanticsFromStoredValue` is in `src/infrastructure/onedb-values/stored-value-semantics.ts`.

### `src/config`

The configuration. `env.schema.ts` validates the environment with zod, `auth.config.ts` the clients and their scopes, and the global `ConfigModule` provides the result under the `APP_CONFIG` token. `src/main.ts` parses the environment once and hands it to `AppModule.forRoot(config)`; without a configuration, as in the test suites, the module parses `process.env`.

`parseEnv` refuses a non-empty value of a setting that was removed (`REMOVED_VARIABLES` in `env.schema.ts`): `TRIPLE_MUTATION_TOKEN` ([API layer, "Authentication, scopes and TLS"](../api/api-layer.md#authentication-scopes-and-tls)) and `DB_SSL` ([README, "Database connection"](../../README.md#database-connection)).

### `src/common`

The global exception filter, the escaping and bounding of caller-chosen text in logs (`log-text.ts`), the HTTP error helpers, the limits of a JSON body, its depth, its values, its objects and arrays, and the members of its objects (`json-depth.ts`), the log levels (`logging/`), and the request context (`request-context.ts`): the client of the current request, which `src/auth` records and `DatabaseService`, `TripleService` and `ValidationController` read.

### Adding a datatype

The lists of the datatypes derive from the rows of the registry (#140): the prefixed names and their expansion to IRIs and back (`rdf/rdf-datatype-registry.ts`), the legacy names (`triples/triple-values.ts`), and from those the Swagger enums, in the order of the rows; the storage of each row (`one-db-value.tables.ts`) gives the tables, their `dataType` enum, the `ValueStorageInput` union and the reads.

To add a datatype:

1. a row in `LITERAL_DATATYPES`;
2. its entry in `LITERAL_TABLES` (without one the build fails);
3. in `sql/OneDB Postgres.sql` its table, its `dataTypes` row and the uniqueness constraint of its values, in the file's `DO` block: `uq_<table>_value` for a column of a fixed size, `ex_<table>_value` for one of variable length, with the table's name in lower case (a qualified table has a unique index on its qualifier and `md5(value)` instead). Without the constraint, a value written twice is stored twice and its reads fail.

The tests then check the catalog and the column types of the schema file against the entries (`tests/onedb-schema.e2e-spec.ts`), each table's uniqueness constraint (`tests/onedb-values.e2e-spec.ts`), the table of the typed values in `docs/api/api-layer.md` against both, and its list "Supported RDF literal datatypes" against the rows (`npm run check:documents`); the specs of the registry and of the mapping, which list every row, need its samples. `tests/fictitious-datatype.spec.ts` adds one with `vi.mock` and shows that parsing in every input style, the storage mapping, the reads and the OpenAPI enums follow.

## SHACL validation

The code is in `src/validation/shacl`. What a client sees of it is in the API layer, ["Validation API"](../api/api-layer.md#validation-api).

### The validator and its worker

`CoreValidationService` is the production validator. It runs `shacl-engine` in a single worker with a serialized queue: a child process of HD ([ADR 0012](../architecture/adr-0012-validation-in-a-child-process.md)), so that running out of its heap ends that process and not HD.

- **The program.** It is typed code of its own (`src/validation/shacl/worker/`), compiled and type-checked with the rest of HD; it imports the ESM-only engine through `require`, as Node 22 loads it (`module` `node20`). The process runs that program from its file, so that it is the same code in every setting (#141): the build runs `worker/main.js` beside the compiled service, and from the TypeScript sources (`npm run dev`, the tests) it runs `worker/main.ts` through `scripts/register-typescript.cts`, the hook of `npm run dev` (`workerProgram`). The hook compiles with a development dependency, there wherever the sources run; the reference image runs the build without it.
- **Its input.** It gets each validation over the IPC channel (`worker/protocol.ts`) and none of HD's settings (only `TZ`, `LANG` and `LC_*`).
- **Its life.** On timeout, a crash or running out of its heap, the process is ended and the next validation starts a new one. The process has one listener for each of its events (`message`, `error`, `close`) for as long as it lives, which hands the event to the validation it runs (`WorkerRun`) or forgets a process that ends between validations; once the service stops (`onModuleDestroy`), a validation that waits or comes later gets the retryable `503` instead of a new process.
- **Its log.** The service logs each end of the process (`warn`), each restart (`log`, with why the previous one ended), each timeout (`warn`) and each fallback to a full validation (`log` when its reason differs from that of the fallback before it, `debug` otherwise).

### The constructs and the paths

The SHACL Core parameters that the validator accepts are described once, with what each reads (`SHACL_CORE_CONSTRUCTS` in `shacl-constructs.ts`): the worker's shape check accepts them, the read analysis of incremental validation (`analyzeShapes`) models each by what it reads, and `capabilities()` lists what is refused of them. The namespaces and the RDF terms are in `shacl.constants.ts`, and one walk of an RDF list (`rdf-list.ts`) serves the worker, the analysis and `readShapeTriples`, with one tolerance for a malformed list.

The worker evaluates `sh:zeroOrMorePath` and `sh:oneOrMorePath` itself (`worker/paths.ts`, [ADR 0006](../architecture/adr-0006-deviations-from-shacl-core.md)): it replaces grapoi's step of a pointer for them, walks the nodes with one set of those it has reached, and gives each value it reaches one path, marked so that two validations share one only where grapoi's paths let them (with zero or more, each path of the pointer is a value too). `tests/validation/repetition-paths.spec.ts` compares its values with grapoi's, and its reports with grapoi's evaluation and with SHACL Core, and pins the files of grapoi and the engine that it relies on.

### The validation lock

Writes, the audit of `POST /validation/dataset` and the legacy `POST /validation/subjects/...` routes take `pg_advisory_xact_lock(184702, 1)` (`validationLock` in `core-dataset.ts`) through `CoreValidationService.underValidationLock` and `DatabaseService.exclusiveTransaction`, which queues them in the process without a pooled connection and bounds the wait by `DB_LOCK_TIMEOUT_MS` (API layer, ["Limits on waiting"](../api/api-layer.md#limits-on-waiting)). Every validation holds the lock, so none waits behind another in the worker's queue, which has no limit of its own (#165): a new route that validates takes it too. Shapes are just triples in the same store as the data.

### A write, in full and incrementally

A write validates once, after writing and before commit (`assertWritten`); a dry run validates the planned end state in memory (`validatePlanned`). A transaction itself reads only the triples it deletes and the graphs of the subjects it touches, for its state hash (the whole table when a subject is a literal).

By default the validation reads **the entire `Triples` table**, once (data and shapes as one graph, capped at `SHACL_MAX_DATA_TRIPLES`; the worker heap is `SHACL_WORKER_MAX_OLD_GENERATION_MB`). With `SHACL_INCREMENTAL_VALIDATION=true` it validates only the focus nodes the change can affect (`core-read-patterns.ts`, `core-incremental.ts`), and falls back to a full validation when the shapes are unknown, have changed or are touched by the write, or when what the write can affect takes longer to read than a full validation (`ReadBudget`). It keeps the shapes that a full validation found with a fingerprint of the stored shapes: those of a write once the write has committed (`underValidationLock`), those of an audit or a dry run at once; `GET /validation/capabilities` reports them under `storedShapes`. Several HD processes may serve one database as long as only HD writes the triples. [Incremental SHACL validation](../architecture/incremental-validation.md) describes both. Keep `tests/validation/incremental-equivalence.spec.ts` passing when changing either mode.

`POST /triples/transaction` needs the `triples:transaction` scope. A `dryRun` returns a SHA-256 of the touched subject graphs, and the commit must send it back as `expectedStateHash` (409 if it has gone stale).

### The legacy JSON shape routes

`CoreValidationService` is the only validator: `TripleService` and `SubjectShapeValidationService` require it. The legacy JSON shape routes (`/validation/subjects/...`) are adapters on it. `SubjectShapeValidationService` reads the subject graph through the `SubjectGraphRepository` port, for the `404` of an unknown subject before the lock and for the subject's IRI under it, and takes the verdict from `explicit()` (the JSON shape of the request, converted to RDF) or `resolved()` (the stored shapes). `GET /validation/subjects/:id/shapes` validates nothing: `ShapeResolutionService` picks the summaries that `ShapeRepository` (the `ShapeCatalog` port) reads from the stored shapes.

### Errors, limits and reports

- **Errors.** `InvalidShapesGraph` → 400. `ValidationEngineFailure`, `ValidationTimeout`, `ValidationResourceLimit` and `ValidationWorkLimit` → 503, built by `validationUnavailable` (`validation-errors.ts`) with `code` and `retryable` (`false` for all four, except a worker stopped from outside by a signal, `stoppedFromOutside`), an engine failure with a fixed message.
- **Work limits.** `ValidationWorkLimit` is the worker's own:
  - every step of a path counts the edges it follows (`takeStep` in `worker/paths.ts`), and a validation whose paths follow more than `SHACL_MAX_PATH_EDGES` edges ends there;
  - the worker validates a shape wherever a validation reaches it (`validateEachVisit` in `worker/engine.ts`, #102), except at a node where the validation has already found that the shape conforms (#312), which changes no report (`tests/validation/conforming-shapes.spec.ts`), and a validation that visits more than `SHACL_MAX_SHAPE_VISITS` shapes ends there too;
  - so does one that holds more than `SHACL_MAX_HELD_RESULTS` results, nested ones included (`countEachResult` in `worker/engine.ts`, #302).
- **Reports.** Only `Violation` blocks a write; warnings and info go in `warnings`. A report has one contract (`ShapeValidationResponseDto`, listed in the API layer, ["Validation reports"](../api/api-layer.md#validation-reports)), holds at most `SHACL_MAX_REPORT_RESULTS` results and `REPORT_MAX_CHARACTERS` of them, in a fixed order, and marks a cut report `truncated`; the result codes are in `REPORT_CODES`.

## Authentication and TLS

The code is in `src/auth` and `src/infrastructure/tls`. What a client sees of it is in the API layer, ["Authentication, scopes and TLS"](../api/api-layer.md#authentication-scopes-and-tls).

- **The guard.** HD authenticates services, not people ([ADR 0001](../architecture/adr-0001-authentication-and-authorization.md)). The global `ClientAuthGuard` authenticates through `ClientAuthenticator`, a client certificate whose CN is a client's `certificateSubject` (when `TLS_CLIENT_CERT` is `optional` or `required`) or `Authorization: Bearer <clientId>.<secret>` against `AUTH_CLIENTS` (SHA-256 hashes only), and checks the route's scope. An undecorated route is refused, and `tests/auth/route-scopes.spec.ts` holds the table of the controllers' routes, so add a new route there. The Swagger module serves only the UI and the JSON document, under the public `/docs`; that test lists their routes as well.
- **`shapes:write`** is checked in `TripleService` (`assertShapeScope`: `containsShapeTriples` plus `CoreDatasetRepository.touchesStoredShapes`) inside the write's transaction, right after the validation lock and before anything is written, because only parsed triples and the stored shapes show whether a write touches the shapes. The best-effort batch also checks the whole batch once beforehand, outside the lock, to refuse it before its first item.
- **Before the body.** `PreParsingAuthentication` (a Fastify `onRequest` hook) refuses requests without valid credentials with the guard's `401` before the body is parsed. A request that Fastify's router refuses before any hook, such as a path with an invalid percent-encoding, reaches HD through Fastify's `frameworkErrors` (`setRouterErrorHandler` in `src/http-adapter.ts`), which the hook sets: it gets the same `401`, or HD's error payload and log line.
- **The current client.** The guard records the client on the request; `RequestContextInterceptor` makes it the current client (`currentRequestClient()`, an `AsyncLocalStorage`) for `TripleService` and for `DatabaseService.transaction()`, which sets `hd.client`, `hd.on_behalf_of` and `application_name` local to the transaction.
- **The audit line.** `AuditInterceptor` writes one JSON line (logger context `Audit`) per write on the audit channel (`auditLog` in `src/auth/audit-line.ts`), a logger of its own that every `LOG_LEVEL` writes; a write's line says whether it committed (`markCommitted()` after a write's transaction) and names the peer address.
- **The listener.** `TLS_MODE=required` (the default) serves HTTPS; `TlsContextService` watches the certificate files (and `TLS_CLIENT_CA_FILE`) and swaps them with `setSecureContext`; it watches and loads them through `WatchedPemMaterial` (`src/infrastructure/tls/watched-pem-material.ts`), as `DatabaseService` does its client certificate for PostgreSQL. A log line prints a fingerprint through `fingerprintForLog` (`src/common/log-text.ts`): lowercase hex without colons, the form of the audit lines.
- **Client certificates.** With client certificates the listener requests one without refusing the handshake over it: the guard judges OpenSSL's verdict (`src/auth/client-certificate.ts`) per request and answers `401`, so `/health` stays reachable without one (`tests/tls/mtls.spec.ts` runs a real HTTPS listener with an `openssl` test CA).
- **Development.** `TLS_MODE=off` and `AUTH_DISABLED=true` exist for development and tests, and are refused unless `NODE_ENV` is `development` or `test` ([ADR 0011](../architecture/adr-0011-fail-closed-without-node-env.md)); an empty `AUTH_CLIENTS` without `AUTH_DISABLED` is a startup error.

## DTO validation and dependency injection

- **Decorator metadata.** The global `ValidationPipe` finds a DTO through decorator metadata (`design:paramtypes`). The app's three runners emit it: `tsc` for the build, SWC in Vitest (`unplugin-swc` in `vitest.config.mts`) and, for `npm run dev`, SWC in `scripts/register-typescript.cts`, a hook that compiles each `.ts` file as Node loads it. So the class-validator rules apply in dev and in tests too. tsx and other tools based on esbuild emit no metadata and silently skip DTO validation. The API layer, ["DTO validation"](../api/api-layer.md#dto-validation), names what guards this per runner.
- **A whole `@Body()` or `@Query()` parameter** is typed as a DTO class, not an interface or union: the pipe skips a parameter it sees as `Object`.
- **Request mappers** keep their own checks (for example `resolveLimit`) as a second line: they handle `null`, which `@IsOptional()` lets through, and stay correct for a caller without the pipe. Their messages show only for such a `null` or when the pipe is bypassed.
- **Constructor injection** uses an explicit `@Inject(Token)`, so dependency injection does not depend on decorator metadata: tsx runs the scripts, and tokens such as `APP_CONFIG` have no class to infer.

## Compiler and packages

- **TypeScript settings.** They are `strict` with `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`, with `module` `node20` and `moduleResolution` `node16` (TypeScript 7 removed `node10`; `node20` lets CommonJS code import an ESM-only package, as Node 22 loads it through `require`). To include optional fields, use conditional spreads (`...(x ? { k: x } : {})`) rather than assigning `undefined`.
- **The compiler** is TypeScript 7, the only TypeScript here: standing decisions, ["TypeScript 7, and HD's own hook for the sources"](../architecture/standing-decisions.md#typescript-7-and-hds-own-hook-for-the-sources). `tests/source-rules.helper.ts` uses its API (`typescript/sync`, `typescript/ast`).
- **Dependencies.** `package.json` declares the packages that `src/` imports under `dependencies`, the imports of the validation worker included; `scripts/` (development tools, run through tsx, by Node itself or, for `check:build`, from the build where development dependencies are installed) and `tests/` may also use `devDependencies`. Three production dependencies have no import on purpose: `lodash` and `rdf-validation` pin the versions `shacl-engine` resolves (`rdf-validation` 0.1.3 checks large `xsd:hexBinary` and `xsd:string` values without a stack overflow, #89), and `@fastify/static` is the package `@nestjs/swagger` loads to serve the Swagger UI's assets. `tests/package-dependencies.spec.ts` checks both directions, and that `shacl-engine` resolves the root copies of `grapoi`, `lodash` and `rdf-validation`.
- **Pinned and overridden packages.** The [decision index](../architecture/README.md#other-decisions-and-decision-sections) links to why `@swc/core` stays at 1.16.2, why `package.json` overrides `htmlparser2`, and which packages have an exact version. Read what it links to before you bump one of them.
