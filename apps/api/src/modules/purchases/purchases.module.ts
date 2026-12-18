import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { PurchaseOperationsService } from './purchase-operations.service.js';
import { PurchasesController } from './purchases.controller.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [PurchasesController],
  providers: [{ provide: PurchaseOperationsService,
    useFactory: (database: RuntimeDatabase) =>
      new PurchaseOperationsService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }],
})
export class PurchasesModule {}
