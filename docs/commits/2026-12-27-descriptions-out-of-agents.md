# The descriptions move from AGENTS.md to docs/

## Summary

Issue [#332](https://github.com/SynArch-NL/Trilibre/issues/332), the first of its two pull requests. `AGENTS.md` held the rules for a change and a description of how the code works, together 63 kB, and every coding agent loads it in full. The description moves to a new folder, `docs/development/`, and to the documents that said a part of it already. `AGENTS.md` goes to 33 kB. No rule changes: the table "Rules" keeps its rows, and the rules that stood in the middle of a description stay in `AGENTS.md`, in a list below the table. The second pull request does the rules.

## Changes included

Where each part of `AGENTS.md` went:

| Part | Now in |
| --- | --- |
| "What this is", the list of documents | A table "Read this before you change" in the same section |
| "Commands" | `AGENTS.md` keeps the commands before a commit. The others are in the README, "Development", which gains `check:mutations`, how to run one file or one test, `format`, `check:lint` and `check:documents`; and in "Local Docker workflow" that the stack's certificate names `localhost` |
| "Tests and the database" | `docs/development/testing.md`. `AGENTS.md` keeps that the e2e suites need a disposable PostgreSQL |
| "Storage model", "Layers", "SHACL validation", "Authentication and TLS" | `docs/development/code-structure.md`, the text as it was, under more headings |
| "Conventions": DTO metadata, the mappers, `@Inject`, zod, the TypeScript settings, the declared dependencies | `docs/development/code-structure.md` |
| "Conventions": the compiler and its alias | `docs/architecture/standing-decisions.md`, a new section |

Left out, because another document says it:

| Text | Where it stands |
| --- | --- |
| The list of the tables, that `sql/OneDB Postgres.sql` is the source of truth, that new behavior belongs in services, mapping and validation, and how `Triples` and `valueList` refer to a value | `docs/architecture/core-api-boundaries.md` |
| Which table holds which RDF term, and that a datatype with a table of its own is no typed literal | ADR 0002, and `docs/api/api-layer.md`, "Datatypes and their tables" |
| The removal of `TRIPLE_MUTATION_TOKEN`, its header and `DB_SSL`, and the client id that stays reserved | `docs/api/api-layer.md`, "Authentication, scopes and TLS", and the README, "Database connection" |
| Why `@swc/core` is pinned, and what to check before a bump | The [commit note](2026-10-11-dto-validation-in-tests.md) that the decision index names |
| Why `htmlparser2` is overridden, and when the override goes | The [commit note](2026-12-22-domutils-advisories.md) that the decision index names |
| How the formatter and the linter run | `CONTRIBUTING.md`, "Code style" |
| ShellCheck, and what the smoke tests check | The README, "Development", and `docs/operations/pki.md`, "Testing renewal" |
| That the layer boundaries, optional injection and the other rules of `tests/source-rules.spec.ts` stay there, and not in a rule of Biome | The row on Biome's lint rules in `docs/architecture/README.md` |
| "Keep the API generic" and "Write documentation … in English" in "Conventions" | The rows of "Rules" that said the same; the first now has the examples |

Also:

- "Conventions" asks to update `docs/development/` when what it describes changes, as it did for `api-layer.md` and the README. Before, the description was in `AGENTS.md` itself.
- `scripts/check-documents.mts` checks the paths that the documents in `docs/development/` name, with a sample in `tests/documents.spec.ts`; the row of "Rules" on the documents says so.
- The references to a section that is gone point to its new place: `docs/architecture/README.md`, `standing-decisions.md`, `authentication-implementation-plan.md`, `src/domain/datatypes/literal-datatypes.ts` and `tests/package-dependencies.spec.ts`. In the last two only a comment changes.

## Verification

- Each clause of the four sections that moved was looked up in the new places with a script. The ones it did not find word for word were read one by one: they are reworded, or in the second table above.
- `npm run check:format`, `check:lint`, `typecheck`, `build`, `check:build` and `check:documents` pass, and so does `npm test` against a disposable PostgreSQL.
- An independent review looked at the content that moved, at security, and at the tests and documents; a second reviewer tried to refute its nine findings. Fixed: a link in the README to a section of `CONTRIBUTING.md`, which failed thirteen cases of `tests/documents.spec.ts`; the rule on `shapes:write` for every write path, which no row said in full and which is now in the list below the table; what a change of documents only has to run; the route in the first table to the code structure for the schema file, the compiler settings and the packages; and a row missing in the second table above.
- Left as they are: that a write marks its audit line as committed (`markCommitted()`) was a description, and stands in `docs/development/code-structure.md`; that HD refuses a removed setting at startup is in the plan that the rule on deprecated settings links to.

## Remarks

- The issue places the sentences to keep in the second pull request. They are in this one, because the text around them leaves `AGENTS.md` here.
- The issue asks for at most 28 KiB, and for a check that fails above 32 KiB. Both come with the second pull request, which takes the column "Checked by" out of the table.
- Until then the file is still above 32 KiB, which is as much as some agents read of it, and "Code Review Rules" is at its end. That was so before this change too. The second pull request moves that section to directly below "Rules".
- That a suite with a connection of its own for destructive statements checks it with `assertDisposableTestConnection` is in `docs/development/testing.md`. The second pull request gives it a row of its own, as "review only".
