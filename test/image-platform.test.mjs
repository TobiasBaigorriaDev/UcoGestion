import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

import { imagePlatform, imageTag } from '../infra/deploy/image-platform.mjs';

test('images default to linux/amd64 and keep the harness tags', () => {
  assert.equal(imagePlatform({}), 'linux/amd64');
  assert.equal(imageTag('api', 'linux/amd64', 'operations'), 'uconext-api:operations');
});

test('linux/arm64 is accepted and gets its own tag so it never replaces the amd64 image', () => {
  assert.equal(imagePlatform({ IMAGE_PLATFORM: 'linux/arm64' }), 'linux/arm64');
  assert.equal(imageTag('worker', 'linux/arm64', 'operations'), 'uconext-worker:operations-arm64');
  assert.equal(imageTag('web', 'linux/arm64', 'reproduced'), 'uconext-web:reproduced-arm64');
});

test('any other platform is rejected', () => {
  for (const value of ['', 'linux/arm', 'linux/amd64,linux/arm64', 'windows/amd64', 'arm64', 'linux/arm64 ']) {
    assert.throws(() => imagePlatform({ IMAGE_PLATFORM: value }), /IMAGE_PLATFORM/);
  }
});

test('build-images refuses an unsupported platform before calling Docker', () => {
  const result = spawnSync(process.execPath, ['infra/deploy/build-images.mjs'], {
    env: { ...process.env, IMAGE_PLATFORM: 'linux/ppc64le', PATH: '', SOURCE_REVISION: 'test', SOURCE_DATE_EPOCH: '0' },
    encoding: 'utf8', windowsHide: true,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /IMAGE_PLATFORM/);
  assert.doesNotMatch(result.stderr, /ENOENT|spawn docker/);
});
