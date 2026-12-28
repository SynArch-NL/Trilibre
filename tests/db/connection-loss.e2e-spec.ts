import { ServiceUnavailableException } from '@nestjs/common';
import type { QueryResult } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DatabaseService } from '../../src/infrastructure/db/database.service';
import { parseEnv } from '../../src/config/env.schema';
import { asRole, configureOneDbTestEnv, ensureOneDbTestDatabase } from '../onedb-test-db';
import { startTestApp } from '../test-app.helper';

/**
 * Ends the session that waits in PostgreSQL as `waiting` says, as a restart would. As the user that
 * logged in: `onedb_api` does not see what another session waits for.
 */
async function endWaitingSession(admin: DatabaseService, waiting: string): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt++) {
    const [, ended] = (await admin.query(
      asRole(
        'none',
        `SELECT pg_terminate_backend("pid") FROM pg_stat_activity
           WHERE "datname" = current_database() AND ${waiting}`,
      ),
    )) as unknown as QueryResult[];
    if (ended?.rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`No session waits: ${waiting}`);
}

// pg emits 'error' on a checked-out client whose connection ends between two queries. Without a
// listener that event ends the process, together with every request in flight.
describe('A transaction whose PostgreSQL connection ends', () => {
  let database: DatabaseService;
  let admin: DatabaseService;

  beforeAll(async () => {
    configureOneDbTestEnv();
    await ensureOneDbTestDatabase();
    database = new DatabaseService(parseEnv(process.env));
    admin = new DatabaseService(parseEnv(process.env));
  });
  afterAll(async () => {
    await database?.onModuleDestroy();
    await admin?.onModuleDestroy();
  });

  it('answers 503 while the process keeps running, and the next transaction gets a new connection', async () => {
    const failed = database.transaction(async (executor) => {
      const { rows } = await executor.query<{ pid: number }>('SELECT pg_backend_pid() AS "pid"');
      const pid = rows[0]!.pid;
      // Ended between two queries, as while the SHACL worker validates a write.
      await admin.query(asRole('none', `SELECT pg_terminate_backend(${pid})`));
      for (let attempt = 0; attempt < 100; attempt++) {
        const alive = await admin.query('SELECT 1 FROM pg_stat_activity WHERE "pid" = $1', [pid]);
        if (alive.rowCount === 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      return executor.query('SELECT 1');
    });

    await expect(failed).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(failed).rejects.toMatchObject({ message: 'Database connection lost' });

    const next = await database.transaction((executor) =>
      executor.query<{ one: number }>('SELECT 1 AS "one"'),
    );
    expect(next.rows).toEqual([{ one: 1 }]);
  });

  // Here PostgreSQL ends the session in the middle of a statement: it answers the statement with a
  // FATAL error first, and closes the connection after.
  it.each([
    ['a read', (sql: string) => database.query(sql)],
    ['a transaction', (sql: string) => database.transaction((executor) => executor.query(sql))],
  ])(
    'answers 503 when it ends during a statement of %s, and the next one succeeds',
    async (_, run) => {
      for (let round = 0; round < 5; round++) {
        const failed = run('SELECT pg_sleep(30)').then(
          () => undefined,
          (error: unknown) => error,
        );
        await endWaitingSession(admin, `"wait_event" = 'PgSleep'`);
        const error = await failed;
        expect(error).toBeInstanceOf(ServiceUnavailableException);
        expect(error).toMatchObject({ message: 'Database connection lost' });
        expect((await run('SELECT 1 AS "one"')).rows).toEqual([{ one: 1 }]);
      }
    },
    20_000,
  );
});

describe('A request that only reads, whose PostgreSQL connection ends', () => {
  it('answers 503, and the same request then succeeds', async () => {
    const { app, db } = await startTestApp();
    const admin = new DatabaseService(parseEnv(process.env));
    try {
      let answer!: Promise<{ statusCode: number; json(): unknown }>;
      // The lock keeps the read waiting until its session is ended.
      await admin.transaction(async (executor) => {
        await executor.query(
          asRole('onedb_owner', 'LOCK TABLE "Triples" IN ACCESS EXCLUSIVE MODE'),
        );
        answer = app.inject({ method: 'GET', url: '/triples' }).then((response) => response);
        await endWaitingSession(db, `"wait_event_type" = 'Lock'`);
      });
      const response = await answer;
      expect(response.json()).toMatchObject({
        statusCode: 503,
        message: 'Database connection lost',
      });
      expect(response.statusCode).toBe(503);
      expect((await app.inject({ method: 'GET', url: '/triples' })).statusCode).toBe(200);
    } finally {
      await admin.onModuleDestroy();
      await app.close();
    }
  });
});
