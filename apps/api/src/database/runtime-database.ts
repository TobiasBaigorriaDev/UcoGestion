import { Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';

import { createPool, resolvePoolMax } from './create-pool.js';

/** The only tenant pool of the API process. Modules share it so the connection total stays bounded. */
@Injectable()
export class RuntimeDatabase implements OnApplicationShutdown {
  readonly pool = createPool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 10_000,
    max: resolvePoolMax(),
  }, 'database');

  // Runs after the HTTP server drains, so in-flight requests can still finish their transactions.
  async onApplicationShutdown(): Promise<void> { await this.pool.end(); }
}

@Module({ providers: [RuntimeDatabase], exports: [RuntimeDatabase] })
export class RuntimeDatabaseModule {}
