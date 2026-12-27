# The rules in short in AGENTS.md, and in full with their checks in docs/

## Summary

Issue [#332](https://github.com/SynArch-NL/Trilibre/issues/332), the second of its two pull requests. The table "Rules" of `AGENTS.md` moves to `docs/development/rules-and-checks.md`, with the column that names the check of each rule. `AGENTS.md` keeps every rule in one or two sentences, without its check. It goes from 33 kB to 24 kB.

## Changes included

- **The 37 rows of "Rules"** stand in `docs/development/rules-and-checks.md` as they were; in four of them only a reference to `AGENTS.md` or a link is adapted. `AGENTS.md` has each of them in short; rows that belong together are one there: the fields and the size of a request, the layers and the SQL, the worker and the process of the validation, the declared packages and their versions, and the formatter and the linter.
- **The sentences below the table** are in both, in the new document with their check.
- **New: the full text is as binding as `AGENTS.md`.** It holds where the two differ, and a change of a rule changes both. A pull request that loosens or removes a rule, or its check, says so in its description and links the decision of the owner.
- **"Code Review Rules"** stands directly below "Rules", with the same text. It was at the end of the file, beyond the 32 KiB that some agents read.
- **"Review before a pull request is ready"** no longer repeats steps 2 and 4 of "Pull requests and review" and "Work and decisions". Changed by a decision of the owner: a security weakness that the pull request itself brings may be reported on that pull request, because that code is not on `main` yet. Every other weakness stays private, as before, and so do one whose report reveals a weakness elsewhere and a committed secret or personal data.
- **`npm run check:documents`** fails when `AGENTS.md` is larger than 32 KiB, with a test in `tests/documents.spec.ts`.
- The comments in the tests that named "Rules" of `AGENTS.md` name the new document. The README and the decision index do too.

## Verification

- A script looked up each sentence of the old `AGENTS.md` in the new one and in `rules-and-checks.md`. It did not find word for word: the introductions of the table and of the list, the adapted references, and the parts of "Review before a pull request is ready" that are changed above.
- `npm run check:format`, `check:lint`, `typecheck`, `build`, `check:build`, `check:documents` and `npm test` (134 files, 2,486 tests) pass.
- Two independent reviewers read the change, one the rules and one the check, the tests and the references; a third tried to refute what they found. No P0 or P1. Thirteen of the fourteen findings stood and are fixed here. The ones that mattered most: the first text on security weaknesses left one that is neither in the pull request nor on `main` without a rule, and let a committed secret be reported in public; three short rules asked more or less than their full text; and nothing said which of the two texts holds.

## Remarks

- The issue lets "This repository has moved to the way of working in 'Work and decisions'" go, because the shared agreements would no longer have that condition. They still do, so the sentence stays until they change.
- The issue has thirteen rules, those that a test or CI fails on, in the new document only. They are in `AGENTS.md` in short here, as a group of their own: whether they leave it is still a decision of the owner. The file stays below the 28 KiB of the issue with them, also with the 3 kB by which the shared agreements will grow.
