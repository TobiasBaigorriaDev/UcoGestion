import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { SalesController } from './sales.controller.js';
import { SalesOperationsService } from './sales-operations.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [SalesController],
  providers: [{ provide: SalesOperationsService,
    useFactory: (database: RuntimeDatabase) => new SalesOperationsService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }],
})
export class SalesModule {}
