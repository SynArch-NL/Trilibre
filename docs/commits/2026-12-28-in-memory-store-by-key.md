# The store in memory of the tests finds values and triples by key

## Summary

Issue [#341](https://github.com/SynArch-NL/Trilibre/issues/341). The unit test "validates a write in full when what it can affect takes longer to read than a full validation" needed almost all of the 5 seconds that a test gets, and went over them on a machine under load. Most of that time was the store in memory of the tests, which went through all its values and all its triples for each triple of the write of 15,000 that the test does.

## Changes included

- `InMemoryOneDb` (`tests/onedb-triples/in-memory-onedb.helper.ts`) keeps the ids of its values and its triples by what makes each unique, and looks them up there. A transaction that throws undoes these too, and a deleted triple leaves them.

The test, what it checks and its time limit do not change, and neither does the code in `src/`.
