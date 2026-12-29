# TypeScript 6 is gone: a hook of HD's own runs the sources

## Summary

Issue [#111](https://github.com/SynArch-NL/Trilibre/issues/111). HD has built with TypeScript 7 since [#95](https://github.com/SynArch-NL/Trilibre/issues/95), but the package `typescript` stayed an alias of the compiler API of TypeScript 6, for `@swc-node/register`, which ran `npm run dev`, and for `tests/source-rules.helper.ts`. `typescript` is now TypeScript 7.1 itself, and no other TypeScript is installed.

- TypeScript 7.1 has a compiler API, which the helper now uses.
- `@swc-node/register` still needs TypeScript 6 ([swc-project/swc-node#1049](https://github.com/swc-project/swc-node/issues/1049)). A hook of HD's own takes its place, `scripts/register-typescript.cts`. The owner agreed to that on 2026-12-29.

What HD does, its API and the settings of the build do not change.

## Changes included

- `package.json` and the lockfile: `typescript` `^7.1.2` instead of the alias, without `@typescript/native` and `@swc-node/register`; 45 packages fewer in the lockfile and one more, a platform package of TypeScript. `npm run build` and `npm run typecheck` call `tsc`, which can only be TypeScript 7 now. The compiler goes from 7.0.2 to 7.1.2.
- `scripts/register-typescript.cts`: compiles each `.ts` file with `@swc/core` as Node loads it, with decorator metadata, class names and source maps. The target and the decorator settings come from `tsconfig.json`, which now includes the `.cts` files of `scripts/`, so that the hook is typechecked.
- `npm run dev`, the validation process when HD runs from its sources (`workerProgram`), and `tests/dto-validation-metadata.spec.ts` use the hook. The validation process gets it by its path from the service, no longer from the working directory.
- `tests/source-rules.helper.ts`: ported to `typescript/sync` and `typescript/ast`. The rules are the same. The new API runs the compiler as a process of its own, so the rule on error texts in logs remembers what it asked of each node. TypeScript 7.1 gives every key of an index signature, such as `process.env.PORT`, one and the same symbol; the helper follows an assignment by that symbol and the key, and `tests/source-rules.spec.ts` has two samples more for it. An import by a relative path is resolved in one way, as `require` finds it, where the old helper asked the type checker first.
- `tests/dto-validation-metadata.spec.ts` runs its check with the options of the `dev` script itself, so that it fails when `npm run dev` runs on something else. `tests/development-env.spec.ts` looks for loaders of an env file in `.cts` files too.
- `README.md`, `docs/api/api-layer.md`, `docs/development/code-structure.md`, ADR 0010, ADR 0012, the decision index and the standing decisions name the hook and TypeScript 7 alone.

## Verification

- The full check of `AGENTS.md`, with `npm test` against PostgreSQL.
- `npm run dev` against a database: `POST /triples` with an invalid body and `GET /triples?limit=abc` answer `400` with the messages of the DTO, a valid triple answers `201`, and an audit runs in the validation process through the hook. It restarts when a file changes, and a stack trace names the line of the TypeScript source.
- The old and the new helper give the same result for every rule over all of `src/`, and over a copy of it with the escaping taken out of the log lines and `import type` turned into `import`. The comparison also took every literal, the lines of each width from 60 to 100, and the modules that each file loads.
- Broken on purpose, each of these fails a test: `npm run dev` through tsx, without the hook or with a path that does not exist, a loader of an env file in the hook, and the key of the index signature left out.
- `npm ci` followed by the prune of the `Dockerfile` leaves the same production packages as before.
- A review from three angles (correctness; security, supply chain, operations and the contract; tests and documentation), and a second reviewer who tried to refute each finding. One P2 and seven P3 stood, and all are fixed here: the rule on error texts in logs took up to 3.8 s of its limit of 5 s and more on a loaded machine (now under 1 s), the index signatures, the two tests above, the figures and the status of ADR 0012, a sentence of this note, and who runs the scripts.

## Remarks

- The hook uses `require.extensions`, which Node documents as deprecated, as `@swc-node/register` did. `module.registerHooks` cannot replace it as it is: it does not find an import without an extension.
- Unlike `@swc-node/register`, the hook keeps no compiled files between runs. Starting HD's modules from the sources takes no longer (0.6 s against 0.7 s).
- The check in CI that the production image has no development packages still names `@typescript/native` and `@typescript/old`. They no longer exist, and the check covers `typescript` itself.
