import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApi } from '../src/configure-api.js';
import { createPool } from '../src/database/create-pool.js';
import { runMigrations } from '../src/database/migrate.js';

const origin = 'http://localhost:3000';
const trustedProxy = '127.0.0.1';

describe('runtime resilience against real PostgreSQL', () => {
  let app: INestApplication;
  let container: StartedPostgreSqlContainer;
  let admin: Pool;
  let previousDatabaseUrl: string | undefined;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    await runMigrations(container.getConnectionUri());
    admin = createPool({ connectionString: container.getConnectionUri(), max: 2 }, 'test-admin');
    await admin.query("CREATE ROLE resilience_runtime LOGIN PASSWORD 'resilience' IN ROLE uco_app");
    const runtime = new URL(container.getConnectionUri());
    runtime.username = 'resilience_runtime';
    runtime.password = 'resilience';
    previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = runtime.toString();
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApi(module.createNestApplication(), { trustedProxyIps: [trustedProxy] });
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
    await admin?.end();
    await container?.stop();
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
  });

  const login = (email: string, forwardedFor: string) => request(app.getHttpServer())
    .post('/api/v1/auth/login').set('Origin', origin).set('X-Forwarded-For', forwardedFor)
    .send({ email, password: 'wrong-password-1' });

  const runtimeConnections = async () => (await admin.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM pg_stat_activity WHERE usename = 'resilience_runtime'")).rows[0]?.count;

  it('limits login attempts per real client address behind the trusted proxy', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) await login('victim@example.com', '203.0.113.1').expect(401);
    await login('victim@example.com', '203.0.113.1').expect(429);
    // Someone else exhausting the limit must not lock the account owner out.
    await login('victim@example.com', '203.0.113.2').expect(401);
    // Only the hop appended by the trusted proxy counts: a forged prefix cannot reset the counter.
    await login('victim@example.com', '198.51.100.9, 203.0.113.1').expect(429);
  });

  it('shares one bounded pool across every module', async () => {
    const responses = await Promise.all(Array.from({ length: 80 }, (_, index) =>
      login(`load-${index}@example.com`, '203.0.113.3')));
    expect(responses.every(response => response.status === 401)).toBe(true);
    expect(await runtimeConnections()).toBeLessThanOrEqual(22);
  });

  it('survives losing idle and checked-out connections and serves again', async () => {
    const pool = createPool({ connectionString: process.env.DATABASE_URL }, 'test-runtime');
    const client = await pool.connect();
    await client.query('SELECT 1');
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'resilience_runtime'");
    await expect.poll(runtimeConnections, { timeout: 5000 }).toBe(0);
    await expect(client.query('SELECT 1')).rejects.toThrow();
    client.release();
    expect((await pool.query<{ one: number }>('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
    await pool.end();
    await request(app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    await login('after-restart@example.com', '203.0.113.4').expect(401);
  });
});
