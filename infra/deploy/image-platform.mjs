// Release images are built for one explicit platform per run. amd64 stays the default
// and keeps the tags the operations harness uses; arm64 targets ARM hosts and is tagged apart.
const supported = new Set(['linux/amd64', 'linux/arm64']);

export function imagePlatform(environment) {
  const value = environment.IMAGE_PLATFORM ?? 'linux/amd64';
  if (!supported.has(value)) throw new Error('IMAGE_PLATFORM must be linux/amd64 or linux/arm64.');
  return value;
}

export function imageTag(target, platform, label) {
  return `uconext-${target}:${label}${platform === 'linux/amd64' ? '' : '-arm64'}`;
}
