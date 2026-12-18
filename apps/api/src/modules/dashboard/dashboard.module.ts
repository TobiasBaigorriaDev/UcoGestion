import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [DashboardController],
  providers: [{ provide: DashboardService,
    useFactory: (database: RuntimeDatabase) =>
      new DashboardService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }],
})
export class DashboardModule {}
