# The store in memory of the tests finds values and triples by key

## Summary

Issue [#341](https://github.com/SynArch-NL/Trilibre/issues/341). The unit test "validates a write in full when what it can affect takes longer to read than a full validation" needed almost all of the 5 seconds that a test gets, and went over them on a machine under load. Most of that time was the store in memory of the tests, which went through all its values and all its triples for each triple of the write of 15,000 that the test does.

## Changes included

- `InMemoryOneDb` (`tests/onedb-triples/in-memory-onedb.helper.ts`) keeps the ids of its values, and its triples, by what makes each of them unique, and looks them up there. A transaction that throws undoes these too, and deleting a triple removes its key.
- Its `readByIds` looks each triple up in a set of the ids asked for.

The test, what it checks and its time limit do not change, and neither does the code in `src/`.

## Verification

- The test, measured in turn with and without the change on the same machine (load average 6 to 7 on 16 cores): 1.2 to 1.3 seconds, against 3.7 to 4.0 without it. At a load of 17 to 20, where the test without the change took 4.4 to 6.1 seconds, it took 1.3 to 2.0 seconds.
- 1,500 random transactions with inserts, deletes and rollbacks on the old and the new store side by side gave the same results, apart from the number `NaN` (Remarks). That was before the change of `readByIds`.
- `npm run check:format`, `check:lint`, `typecheck`, `build`, `check:build` and `check:documents` pass. `npm test`, in three shards that each had a PostgreSQL of their own: all 2,486 tests passed.
- **The independent review:** three reviewers (correctness; security; tests and documentation) and a fourth who tried to refute their findings. No P0, P1 or P2. Two P3 findings are fixed here: `readByIds` still went through all ids for each triple, and this note was unclear and incomplete.

## Remarks

- The number `NaN` is found again once it is stored, as PostgreSQL does, which treats it as equal to itself. The store stored it anew each time before.
- On a machine with far more load than cores the test can still go over its limit: at a load of about 40 one of five runs did, before the change of `readByIds`.
- Seen and left: no test notices when the key of a deleted triple stays behind.
