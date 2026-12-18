import { Pool, type PoolConfig } from 'pg';

import { createJsonLogger } from '../core/observability/logger.js';

const defaultMaxConnections = 20;

/** Total connections one process may open for tenant traffic. Keep the sum of processes below max_connections. */
export function resolvePoolMax(value = process.env.DATABASE_POOL_MAX): number {
  if (value === undefined || value === '') return defaultMaxConnections;
  if (!/^[1-9]\d{0,2}$/.test(value)) throw new Error('DATABASE_POOL_MAX must be an integer between 1 and 999.');
  return Number(value);
}

/**
 * Creates a pool that survives PostgreSQL restarts and failovers. pg emits `error` on the pool for idle
 * connections and on the client for checked-out ones; without a listener either event ends the process.
 * The pool discards the broken connection and opens a new one on the next checkout.
 */
export function createPool(config: PoolConfig, component: string): Pool {
  const logger = createJsonLogger({ component });
  const pool = new Pool(config);
  const report = (error: Error & { readonly code?: string }) => {
    // Driver messages may include connection details, so only the stable code is logged.
    logger.error({ error_code: error.code ?? error.name }, 'PostgreSQL connection lost');
  };
  pool.on('error', report);
  // The pool removes its own listener while a client is checked out.
  pool.on('connect', (client) => { client.on('error', () => undefined); });
  return pool;
}
