import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { BranchManagementService } from './branch-management.service.js';
import { BranchReadService } from './branch-read.service.js';
import { BranchesController } from './branches.controller.js';
import { CashRegisterManagementService } from './cash-register-management.service.js';
import { BranchDeactivationService } from './branch-deactivation.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [BranchesController],
  providers: [
    { provide: BranchDeactivationService, useFactory: (database: RuntimeDatabase) => new BranchDeactivationService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
    { provide: BranchReadService, useFactory: (database: RuntimeDatabase) => new BranchReadService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
    { provide: BranchManagementService, useFactory: (database: RuntimeDatabase) => new BranchManagementService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
    { provide: CashRegisterManagementService, useFactory: (database: RuntimeDatabase) => new CashRegisterManagementService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
  ],
})
export class BranchesModule {}
