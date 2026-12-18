import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { SupplierManagementService } from './supplier-management.service.js';
import { SuppliersController } from './suppliers.controller.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [SuppliersController],
  providers: [
    {
      provide: SupplierManagementService,
      useFactory: (database: RuntimeDatabase) =>
        new SupplierManagementService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
  ],
  exports: [SupplierManagementService],
})
export class SuppliersModule {}
