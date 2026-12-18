import type { Pool, PoolClient } from 'pg';

import { createPool } from '../../database/create-pool.js';

export interface PlatformDatabaseOptions {
  readonly connectionString: string;
}

export class PlatformDatabase {
  private readonly pool: Pool;

  constructor(options: PlatformDatabaseOptions) {
    this.pool = createPool({ connectionString: options.connectionString, connectionTimeoutMillis: 10_000, max: 2 }, 'platform-database');
  }

  async withClient<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('SET ROLE uco_platform');
      return await work(client);
    } finally {
      try {
        await client.query('RESET ROLE');
      } finally {
        client.release();
      }
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.close();
  }
}
