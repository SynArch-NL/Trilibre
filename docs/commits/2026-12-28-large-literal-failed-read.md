# The test of large literals says what a failed read answered

## Summary

Issue [#334](https://github.com/SynArch-NL/Trilibre/issues/334). `storedContent` in `tests/large-literal-validation.e2e-spec.ts` reads the stored value back with `GET /triples`. It did not check the status of that response, so a read that failed showed only as `TypeError: Cannot read properties of undefined (reading 'find')`. In CI that hid what HD had answered.

## Changes included

- `storedContent` checks that the status is `200` and shows the first 500 characters of the body when it is not, as the other requests of the file do.

No time limit changes and no retry is added.

## Verification

- The suite passes against a disposable PostgreSQL 16: 8 tests.
- With the read made to fail (`limit=0`), the test fails with the status and the body: `{"statusCode":400,"message":"limit must not be less than 1",…}: expected 400 to be 200`.
- `npm run check:format`, `check:lint`, `typecheck`, `build`, `check:build` and `check:documents` pass. `npm test`, in three shards that each had a PostgreSQL of their own: 2,485 of 2,486 tests passed. The one that failed ran out of its 5 seconds on a machine under load, without the change too ([#341](https://github.com/SynArch-NL/Trilibre/issues/341)).
- **The independent review:** three reviewers (correctness; security; tests and documentation) and a fourth who tried to refute their findings. Their one finding, a P3, was that this note lacked its last section.

## Remarks

- None.
