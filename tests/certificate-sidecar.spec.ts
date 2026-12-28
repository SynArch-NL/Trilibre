import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// How the certificate sidecar (scripts/pki/issue-and-renew.sh) ends (#331): a stop signal ends it at
// once with its children, also one that comes while a child starts. The script runs with a stand-in
// for `step`. A moment between two lines is reached with a line added to a copy of the script, and a
// child that loses the signal, as one does that has only just been forked, by one that ignores it.

const SCRIPT = readFileSync('scripts/pki/issue-and-renew.sh', 'utf8');
const DAEMON = 'after-renew" "$CRT" "$KEY" &\n';
const MARKER = '  touch "$READY_MARKER"\n';
const SLEEPER = '    sleep 60 &\n';
const STOP_SELF = 'kill -TERM $$\n';

/** Far above what a stop takes, and far below the 60 seconds of the sleeper that a hanging one waits for. */
const LIMIT_MS = 10_000;

/** The image of the sidecar runs the script with BusyBox, whose shell forks and waits in its own way. */
const shells = [['sh'], ['busybox', 'sh']].map((shell) => ({
  shell,
  called: shell.join(' '),
  missing: process.platform === 'win32' || spawnSync(shell[0]!, ['--help']).error !== undefined,
}));

/** The script with `replacement` instead of `line`, which it must hold once. */
function changed(line: string, replacement: string): string {
  expect(SCRIPT.split(line)).toHaveLength(2);
  return SCRIPT.replace(line, () => replacement);
}

for (const { shell, called, missing } of shells)
  describe.skipIf(missing)(
    `the certificate sidecar under ${called}`,
    { timeout: 3 * LIMIT_MS },
    () => {
      let dir: string, name: string, sidecar: ChildProcess | undefined;

      beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'hd-sidecar-'));
        name = dir.slice(dir.lastIndexOf('/') + 1);
      });
      afterEach(() => {
        if (groupIsAlive()) process.kill(-sidecar!.pid!, 'SIGKILL');
        sidecar = undefined;
        rmSync(dir, { recursive: true, force: true });
        rmSync(`/tmp/${name}.issued`, { force: true });
      });

      /** Starts the script in a process group of its own; `renew` and `verify` are what the stand-in does. */
      function start(script: string, { renew = 'exec sleep 300', verify = 'exit 0' } = {}): void {
        const file = (path: string, content: string, mode = 0o600): string => {
          writeFileSync(join(dir, path), content, { mode });
          return join(dir, path);
        };
        file(
          'step',
          `#!/bin/sh
case "$1 $2" in
  'ca bootstrap') mkdir -p "$STEPPATH/certs" && echo root > "$STEPPATH/certs/root_ca.crt" ;;
  'ca certificate') echo crt > "$4" && echo key > "$5" ;;
  'ca renew') ${renew} ;;
  'certificate verify') ${verify} ;;
esac
`,
          0o700,
        );
        sidecar = spawn(shell[0]!, [...shell.slice(1), file('sidecar.sh', script)], {
          detached: true,
          stdio: 'ignore',
          env: {
            PATH: `${dir}:${process.env.PATH}`,
            CA_URL: 'https://ca.test',
            CA_FINGERPRINT: 'fingerprint',
            CA_PROVISIONER: 'provisioner',
            CA_PROVISIONER_PASSWORD_FILE: file('password', 'password'),
            CERT_SUBJECT: 'subject.test',
            CERT_DIR: dir,
            CERT_NAME: name,
            STEPPATH: join(dir, 'steppath'),
          },
        });
      }

      function groupIsAlive(): boolean {
        try {
          return sidecar?.pid !== undefined && process.kill(-sidecar.pid, 0);
        } catch {
          return false;
        }
      }

      /** Waits until each child has made its file: `daemon` or `sleeper`. */
      async function started(...children: string[]): Promise<void> {
        for (const child of children) {
          await expect.poll(() => existsSync(join(dir, child)), { timeout: LIMIT_MS }).toBe(true);
        }
      }

      /** The exit code of the sidecar, once it has ended and left no process of its group behind. */
      async function ended(): Promise<number | null> {
        if (sidecar!.exitCode === null && sidecar!.signalCode === null) {
          await once(sidecar!, 'exit', { signal: AbortSignal.timeout(LIMIT_MS) });
        }
        expect(sidecar!.signalCode).toBeNull();
        expect(groupIsAlive()).toBe(false);
        return sidecar!.exitCode;
      }

      it.each(['SIGTERM', 'SIGINT'] as const)('ends with its children on a %s', async (signal) => {
        start(changed(SLEEPER, '    (: > "$CERT_DIR/sleeper"; exec sleep 60) &\n'), {
          renew: ': > "$CERT_DIR/daemon"; exec sleep 300',
        });
        await started('daemon', 'sleeper');

        sidecar!.kill(signal);

        expect(await ended()).toBe(0);
      });

      it('ends with exit code 0 on a stop signal right after the marker that makes it healthy', async () => {
        start(changed(MARKER, MARKER + STOP_SELF));

        expect(await ended()).toBe(0);
      });

      it('ends on a stop signal between the start of the daemon and the next line', async () => {
        start(changed(DAEMON, DAEMON + STOP_SELF));

        expect(await ended()).toBe(0);
      });

      it('ends on a stop signal between the start of the sleeper and the next line', async () => {
        start(changed(SLEEPER, SLEEPER + STOP_SELF));

        expect(await ended()).toBe(0);
      });

      it('ends a sleeper that loses the signal', async () => {
        start(changed(SLEEPER, `    (trap '' TERM; : > "$CERT_DIR/sleeper"; exec sleep 60) &\n`));
        await started('sleeper');

        sidecar!.kill('SIGTERM');

        expect(await ended()).toBe(0);
      });

      it('ends a daemon that loses the first signal', async () => {
        start(SCRIPT, {
          renew: `trap '' TERM; : > "$CERT_DIR/daemon"; sleep 0.5; trap - TERM; exec sleep 300`,
        });
        await started('daemon');

        sidecar!.kill('SIGTERM');

        expect(await ended()).toBe(0);
      });

      it('ends with exit code 1 and without its daemon when the certificate no longer verifies', async () => {
        start(changed(SLEEPER, '    sleep 0 &\n'), { verify: 'exit 1' });

        expect(await ended()).toBe(1);
      });
    },
  );
