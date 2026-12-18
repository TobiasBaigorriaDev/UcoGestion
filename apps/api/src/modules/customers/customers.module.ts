import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { CustomerManagementService } from './customer-management.service.js';
import { CustomersController } from './customers.controller.js';
import { CustomerAccountService } from './customer-account.service.js';
import { CustomerAccountsController } from './customer-accounts.controller.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [CustomersController, CustomerAccountsController],
  providers: [
    { provide: CustomerAccountService, useFactory: (database: RuntimeDatabase) =>
      new CustomerAccountService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
    {
      provide: CustomerManagementService,
      useFactory: (database: RuntimeDatabase) =>
        new CustomerManagementService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
  ],
  exports: [CustomerManagementService, CustomerAccountService],
})
export class CustomersModule {}
