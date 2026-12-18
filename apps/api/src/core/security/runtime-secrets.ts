import { createHash, timingSafeEqual } from 'node:crypto';

type Environment = Readonly<Record<string, string | undefined>>;

const developmentRateLimitPepper = 'uconext-development-rate-limit-pepper';

export function resolveRateLimitPepper(environment: Environment = process.env): string {
  const pepper = environment.RATE_LIMIT_PEPPER;
  if (environment.NODE_ENV !== 'production') return pepper ?? developmentRateLimitPepper;
  if (pepper === undefined || pepper.length < 32 || pepper === developmentRateLimitPepper) {
    throw new Error('RATE_LIMIT_PEPPER must be a private value of at least 32 characters in production.');
  }
  return pepper;
}

/** Undefined leaves metrics open, which is only possible outside production. */
export function resolveMetricsToken(environment: Environment = process.env): string | undefined {
  const token = environment.METRICS_TOKEN || undefined;
  if (token === undefined && environment.NODE_ENV !== 'production') return undefined;
  if (token === undefined || token.length < 32) {
    throw new Error('METRICS_TOKEN must contain at least 32 characters.');
  }
  return token;
}

export function bearerMatches(authorization: string | undefined, token: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(authorization ?? ''), digest(`Bearer ${token}`));
}
