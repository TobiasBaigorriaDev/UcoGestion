import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApi } from '../src/configure-api.js';
import { resolveMetricsToken, resolveRateLimitPepper } from '../src/core/security/runtime-secrets.js';
import { createShutdown } from '../src/graceful-shutdown.js';

const token = 'metrics-token-for-tests-0123456789abcdef';

afterEach(() => { vi.unstubAllEnvs(); });

describe('production secrets', () => {
  it.each([undefined, '', 'short', 'uconext-development-rate-limit-pepper'])(
    'rejects the rate limit pepper %s in production', value => {
      expect(() => resolveRateLimitPepper({ NODE_ENV: 'production', RATE_LIMIT_PEPPER: value })).toThrow('RATE_LIMIT_PEPPER');
    });
  it.each([undefined, '', 'short'])('rejects the metrics token %s in production', value => {
    expect(() => resolveMetricsToken({ NODE_ENV: 'production', METRICS_TOKEN: value })).toThrow('METRICS_TOKEN');
  });
  it('accepts configured values and keeps local development usable', () => {
    expect(resolveRateLimitPepper({ NODE_ENV: 'production', RATE_LIMIT_PEPPER: 'p'.repeat(32) })).toBe('p'.repeat(32));
    expect(resolveMetricsToken({ NODE_ENV: 'production', METRICS_TOKEN: token })).toBe(token);
    expect(resolveRateLimitPepper({})).toBe('uconext-development-rate-limit-pepper');
    expect(resolveMetricsToken({})).toBeUndefined();
  });
});

describe('metrics access', () => {
  it('requires the technical credential once it is configured', async () => {
    vi.stubEnv('METRICS_TOKEN', token);
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = configureApi(module.createNestApplication());
    await app.init();
    try {
      const http = () => request(app.getHttpServer()).get('/api/v1/metrics');
      const rejected = await http().expect(401);
      expect(rejected.headers['content-type']).toContain('application/problem+json');
      expect(rejected.body).toMatchObject({ code: 'METRICS_CREDENTIAL_INVALID' });
      await http().set('Authorization', `Bearer ${token}x`).expect(401);
      const accepted = await http().set('Authorization', `Bearer ${token}`).expect(200);
      expect(accepted.text).toContain('uconext_http_requests_total');
      await request(app.getHttpServer()).get('/api/v1/health/live').expect(200);
    } finally { await app.close(); }
  });
});

describe('graceful shutdown', () => {
  const logger = { info: vi.fn(), error: vi.fn() };

  it('closes the application before flushing traces, once, and exits cleanly', async () => {
    const steps: string[] = [];
    const exit = vi.fn();
    const shutdown = createShutdown({ logger, exit, timeoutMs: 1000,
      closeApp: async () => { steps.push('app'); }, stopTracing: async () => { steps.push('tracing'); } });
    await Promise.all([shutdown(), shutdown()]);
    expect(steps).toEqual(['app', 'tracing']);
    expect(exit.mock.calls).toEqual([[0]]);
  });
  it('treats an unreachable trace collector as non-fatal', async () => {
    const exit = vi.fn();
    await createShutdown({ logger, exit, timeoutMs: 1000, closeApp: async () => {},
      stopTracing: async () => { throw new Error('ECONNREFUSED'); } })();
    expect(exit.mock.calls).toEqual([[0]]);
  });
  it('reports failure when the application cannot close in time', async () => {
    const exit = vi.fn();
    await createShutdown({ logger, exit, timeoutMs: 20, closeApp: () => new Promise(() => {}),
      stopTracing: async () => {} })();
    expect(exit.mock.calls).toEqual([[1]]);
  });
});
