# The rules in short in AGENTS.md, and in full with their checks in docs/

## Summary

Issue [#332](https://github.com/SynArch-NL/Trilibre/issues/332), the second of its two pull requests. The table "Rules" of `AGENTS.md` moves to `docs/development/rules-and-checks.md`, with the column that names the check of each rule. `AGENTS.md` keeps the rules that limit what may be built, that protect data, access or the API contract, or that only the review checks, each in one or two sentences. It goes from 33 kB to 22 kB.

## Changes included

- **The 37 rows of "Rules"** stand word for word in `docs/development/rules-and-checks.md`. Of these, 24 are in `AGENTS.md` in short: the two on the fields and the size of a request are one there, and so are the three on the layers and the SQL. The other thirteen stand only in the new document. A test or CI fails on each of them: the shapes that incremental validation keeps, the helpers of the spec files, `.env`, the reference image, the declared packages, the Node version and the advisories, what is declared once, spreads into `push`, the documents, the worker and the process of the validation, the formatter and the linter.
- **The sentences below the table** are in both, in the new document with their check.
- **New: those rules are as binding as the ones in `AGENTS.md`.** A pull request that loosens or removes a rule, or its check, says so in its description and links the decision of the owner.
- **"Code Review Rules"** stands directly below "Rules", with the same text. It was at the end of the file, beyond the 32 KiB that some agents read.
- **"Review before a pull request is ready"** no longer repeats step 2 of "Pull requests and review". Changed by a decision of the owner: a security weakness that the pull request itself brings may be reported on that pull request, because that code is not on `main` yet. One that is already on `main` stays private, as before.
- **`npm run check:documents`** fails when `AGENTS.md` is larger than 32 KiB, with a test in `tests/documents.spec.ts`.
- The comments in the tests that named "Rules" of `AGENTS.md` name the new document. The README and the decision index do too.

## Verification

- A script looked up each sentence of the old `AGENTS.md` in the new one and in `rules-and-checks.md`. Of 374 it did not find 14 word for word: the introductions of the table and of the list, and the parts of "Review before a pull request is ready" that are changed above.

## Remarks

- The issue lets "This repository has moved to the way of working in 'Work and decisions'" go, because the shared agreements would no longer have that condition. They still do, so the sentence stays until they change.
- `AGENTS.md` stays below the 28 KiB of the issue with room for the 3 kB by which the shared agreements will grow.
