import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { Pool } from 'pg';

import { createPool } from './database/create-pool.js';

@Injectable()
export class DatabaseReadinessService implements OnApplicationShutdown {
  private readonly pool: Pool | undefined;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    this.pool = connectionString === undefined ? undefined : createPool({ connectionString, connectionTimeoutMillis: 3000, max: 2, query_timeout: 3000 }, 'database-readiness');
  }

  async isReady(): Promise<boolean> {
    if (this.pool === undefined) {
      return false;
    }

    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool?.end();
  }
}
