import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

it('T235 pins runtime and pnpm, freezes dependencies and separates migration from service startup', () => {
  const dockerfile=readFileSync('../../infra/deploy/Dockerfile','utf8');
  expect(dockerfile).toMatch(/FROM node:24\.15\.0-bookworm-slim@sha256:[a-f0-9]{64}/);
  expect(dockerfile).toContain('pnpm@11.19.0');
  expect(dockerfile).toContain('pnpm install --frozen-lockfile');
  for(const image of ['web','api','worker'])expect(dockerfile).toContain(`AS ${image}`);
  const rollout=readFileSync('../../infra/deploy/rollout.ps1','utf8');
  expect(rollout.indexOf('run --rm migrate')).toBeLessThan(rollout.indexOf('up -d --wait'));
  expect(rollout).toContain('smoke.ps1');
  expect(dockerfile).not.toContain('schema push');
});

it('gives each service only its own secrets and time to drain', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'uconext-compose-'));
  try {
    const file = (name: string, content: string) => {
      const path = join(directory, name);
      writeFileSync(path, content);
      return path;
    };
    const image = `example.com/uconext@sha256:${'a'.repeat(64)}`;
    const { stdout } = await promisify(execFile)('docker', ['compose', '-f', '../../infra/deploy/compose.yaml', 'config', '--format', 'json'], {
      env: { ...process.env, API_IMAGE: image, WORKER_IMAGE: image, WEB_IMAGE: image, MIGRATION_DATABASE_URL: 'postgresql://migration',
        API_ENV_FILE: file('api.env', 'DATABASE_URL=api\nPLATFORM_DATABASE_URL=platform\n'),
        WORKER_ENV_FILE: file('worker.env', 'DATABASE_URL=worker\nEMAIL_GATEWAY_TOKEN=email\n') },
    });
    const { services } = JSON.parse(stdout) as { services: Record<string, { environment?: Record<string, string>; stop_grace_period?: string }> };
    expect(services.web?.environment ?? {}).toEqual({});
    expect(services.api?.environment).toEqual({ DATABASE_URL: 'api', PLATFORM_DATABASE_URL: 'platform' });
    expect(services.worker?.environment).toEqual({ DATABASE_URL: 'worker', EMAIL_GATEWAY_TOKEN: 'email' });
    expect(services.api?.stop_grace_period).toBe('25s');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
