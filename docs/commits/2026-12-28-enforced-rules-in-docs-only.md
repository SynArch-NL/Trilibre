# The rules that a test or CI fails on, in docs/ only

## Summary

The last part of issue [#332](https://github.com/SynArch-NL/Trilibre/issues/332). `AGENTS.md` no longer has the thirteen rules that a test or CI fails on, as a group "A test or CI fails on these". They are in `docs/development/rules-and-checks.md` only, where their full text already was. The limit of 32 KiB on the file, which stood in the same group, goes with them. `AGENTS.md` goes from 24.2 kB to 22.9 kB.

The owner decided this on 2026-12-28, on the condition that the rules stay enforced.

## Changes included

- **`AGENTS.md`** says below its rules where the others are, and that they are as binding.
- **Three of the thirteen are enforced only in part,** so what only the review checks stays in `AGENTS.md`:
  - the validation worker reads of the engine only what `engine.ts` types. That is the whole rule, so its row moves to "No test or check covers these in full";
  - the lexical forms and the limits of the integer types are declared once, also in another spelling;
  - the paths, the scripts and the lists of the documents are right, also where `npm run check:documents` does not look.
- **The condition is a rule now,** in `rules-and-checks.md`: a rule that loses its test or check goes back to `AGENTS.md` in short, in the same pull request.
- `docs/development/testing.md`, `code-structure.md` and the README name both places of the rules. The decision index has the decision.

No rule is loosened or removed, and no test or check changes.

## Verification

- Each of the thirteen rules was broken in a copy of the repository, in 24 ways, and the test or check that the rule names was run on it. It failed on 22 of them. The two that passed are parts that stay in `AGENTS.md`: a field of the engine that `engine.ts` does not type, and a path that is gone in a document whose paths the check does not read.
- Read, not tried: the step of the TLS smoke test that inspects the reference image, and `npm audit`. Both run in jobs that `main` requires.
- `npm run check:documents` passes. The change is to nothing but documents.
- One lighter review, by an independent reviewer. No P0 or P1, two P2 and four P3, all fixed here except the first sentence on the rules in `AGENTS.md`, which its section "Rules" completes. The review found the third part that nothing enforces: a second lexical form or limit in another spelling passes `tests/source-rules.spec.ts`.

## Remarks

- "This repository has moved to the way of working in 'Work and decisions'" still stays in `AGENTS.md`, because the shared agreements still have the condition that it answers.
