import { ServiceUnavailableException } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DatabaseService } from '../../src/infrastructure/db/database.service';
import { parseEnv } from '../../src/config/env.schema';
import {
  asRole,
  configureOneDbTestEnv,
  connectAsSuperuser,
  ensureOneDbTestDatabase,
} from '../onedb-test-db';
import { startTestApp } from '../test-app.helper';

/** Ends the session that `waiting` describes in `pg_stat_activity`, as a restart would. */
async function endSession(superuser: Client, waiting: string): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt++) {
    const { rowCount } = await superuser.query(
      `SELECT pg_terminate_backend("pid") FROM pg_stat_activity
         WHERE "datname" = current_database() AND "pid" <> pg_backend_pid() AND ${waiting}`,
    );
    if (rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`No session waits: ${waiting}`);
}

// pg emits 'error' on a checked-out client whose connection ends between two queries. Without a
// listener that event ends the process, together with every request in flight.
describe('A transaction whose PostgreSQL connection ends', () => {
  let database: DatabaseService;
  let admin: DatabaseService;
  let superuser: Client;

  beforeAll(async () => {
    configureOneDbTestEnv();
    await ensureOneDbTestDatabase();
    database = new DatabaseService(parseEnv(process.env));
    admin = new DatabaseService(parseEnv(process.env));
    superuser = await connectAsSuperuser();
  });
  afterAll(async () => {
    await database?.onModuleDestroy();
    await admin?.onModuleDestroy();
    await superuser?.end();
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
        const failed = run('SELECT pg_sleep(30) AS "connection-loss"').then(
          () => undefined,
          (error: unknown) => error,
        );
        await endSession(
          superuser,
          `"wait_event" = 'PgSleep' AND "query" LIKE '%connection-loss%'`,
        );
        const error = await failed;
        expect(error).toBeInstanceOf(ServiceUnavailableException);
        expect(error).toMatchObject({ message: 'Database connection lost' });
        expect((await run('SELECT 1 AS "one"')).rows).toEqual([{ one: 1 }]);
      }
    },
    20_000,
  );

  // A shutdown ends the parallel workers of a statement too. PostgreSQL then fails the statement
  // with 57P01 while the session is still there, so no end of the connection follows.
  it('answers 503 when only a parallel worker of a statement of a transaction ends', async () => {
    const failed = database
      .transaction(async (executor) => {
        await executor.query('SET LOCAL debug_parallel_query = on');
        await executor.query('SELECT pg_sleep(30) AS "connection-loss"');
      })
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    await endSession(
      superuser,
      `"backend_type" = 'parallel worker' AND "wait_event" = 'PgSleep' AND "query" LIKE '%connection-loss%'`,
    );
    const error = await failed;
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error).toMatchObject({ message: 'Database connection lost' });
    const next = await database.transaction((executor) => executor.query('SELECT 1 AS "one"'));
    expect(next.rows).toEqual([{ one: 1 }]);
  }, 20_000);
});

describe('A request that only reads, whose PostgreSQL connection ends', () => {
  let app: NestFastifyApplication;
  let superuser: Client;
  let holder: Client;

  beforeAll(async () => {
    ({ app } = await startTestApp());
    superuser = await connectAsSuperuser();
    holder = await connectAsSuperuser();
  });
  afterAll(async () => {
    await holder?.end();
    await superuser?.end();
    await app?.close();
  });

  it('answers 503, and the same request then succeeds', async () => {
    // The lock keeps the read waiting until its session is ended.
    await holder.query('BEGIN; LOCK TABLE "Triples" IN ACCESS EXCLUSIVE MODE');
    const answer = app.inject({ method: 'GET', url: '/triples' }).then((response) => response);
    await endSession(superuser, `"wait_event_type" = 'Lock'`);
    const response = await answer;
    await holder.query('ROLLBACK');

    expect(response.json()).toMatchObject({
      statusCode: 503,
      message: 'Database connection lost',
    });
    expect(response.statusCode).toBe(503);
    expect((await app.inject({ method: 'GET', url: '/triples' })).statusCode).toBe(200);
  });
});
