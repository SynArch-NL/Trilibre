# The certificate sidecar stops at once, whenever the stop signal comes

## Summary

Issue [#331](https://github.com/SynArch-NL/Trilibre/issues/331), a request from a consumer that runs `scripts/pki/issue-and-renew.sh` unchanged. A `TERM` or `INT` at an unlucky moment made the sidecar hang for up to 60 seconds, or ended it without its children. From the moment the sidecar has a child, a stop signal now ends it at once, with exit code 0 and no child left behind.

## Changes included

- **`scripts/pki/issue-and-renew.sh`**, for the three moments of the issue:
  - *Between the start of a child and the line that keeps its process ID.* The handler only notes a signal that comes while a child starts; `started` acts on it once the ID is known.
  - *Right after the fork of a child,* which still has the shell's own handler then and loses a `TERM`. The sleeper gets `KILL`, which no process can lose: it has nothing to finish. The daemon gets `TERM` again every 0.1 s until it has ended. It gets no `KILL`, because it may be writing the certificate in place; `step` ends on a `TERM` between two renewals, and finishes one that is running (read in the source of `step` 0.31.0).
  - *Between the start of the daemon and the `trap`.* The `trap` is set before the daemon starts, and before the marker that makes the sidecar healthy.
- The process ID of a sleeper that has ended is forgotten, so that a later `KILL` cannot reach a process that got the same ID.
- **`tests/certificate-sidecar.spec.ts`**, new: each of the three moments, a stop right after the marker, a plain stop with `TERM` and with `INT`, and the exit code 1 when the certificate no longer verifies. It runs the script with a stand-in for `step`, under `sh` and, where it is installed, BusyBox's shell; the tests of a shell that is missing show as skipped.
- `docs/operations/pki.md` says how the sidecar stops; `docs/development/testing.md` and the README name the test.

The settings of the script, its exit code 1 on an expired certificate and the HTTP API do not change.

## Verification

- The experiment of the issue: stops with a `TERM` 0 to 10 ms after the marker appears, with a stand-in for `step`, on a machine under load.

  | Script | Shell | Runs | Exit 0, nothing left | Hung for 4 s | Ended by the signal | Longest stop that did not hang |
  | --- | --- | --- | --- | --- | --- | --- |
  | before | `dash` | 200 | 175 | 9 | 16 | 22 ms |
  | before | `busybox sh` | 200 | 181 | 6 | 13 | 33 ms |
  | after | `dash` | 600 | 600 | 0 | 0 | 282 ms |
  | after | `busybox sh` | 600 | 600 | 0 | 0 | 277 ms |
  | after | `bash` | 600 | 600 | 0 | 0 | 271 ms |

- The new test fails on the script as it was, at all three moments and under both shells, and on the new script with any one of the three parts taken out.
- In the image of the sidecar (`smallstep/step-cli:0.31.0`), with the script as PID 1 and the stand-in for `step`, `docker stop` took 226 to 254 ms, against 114 to 148 ms before.
- `npm run check:format`, `check:lint`, `typecheck`, `build`, `check:build` and `check:documents` pass, and ShellCheck does on the scripts. `npm test`, in three shards that each had a PostgreSQL of their own: 2,499 of 2,500 tests passed. The one that failed ran out of its 5 seconds on a machine under load, as it does on `main` ([#341](https://github.com/SynArch-NL/Trilibre/issues/341)).
- **The independent review:** three reviewers (correctness; security; tests and documentation) and a fourth who tried to refute their findings. No P0, P1 or P2. Six P3 findings are fixed here: a missing shell failed or hid tests instead of skipping them, the time limit of the test did not apply, the order of the `trap` and the marker had no test, and three texts were incomplete or unclear. The reviewers also ran the real `step ca renew --daemon`, 200 signals in quick succession, and 30 stops beside a running PostgreSQL in its PID namespace.

## Remarks

- A stop takes about 0.1 s longer than before, the pause before the daemon gets its second `TERM`.
- Not changed, as the issue leaves it out: a stop signal before the first certificate is issued. The shell has no handler then, so as PID 1 of a container it ignores the signal, and the runtime ends it after its own limit; where it is not PID 1, as in PostgreSQL's PID namespace, the signal ends it at once.
- Not changed: under bash 5.3 a `TERM` to the whole process group can make the `wait` in `stop` loop without end, before and after this change. The image runs the script with BusyBox's shell, and a container runtime signals only the main process.
