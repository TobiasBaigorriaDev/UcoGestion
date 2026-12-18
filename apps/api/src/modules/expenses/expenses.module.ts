import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { ExpenseCategoryManagementService } from './expense-category-management.service.js';
import { ExpenseCategoriesController } from './expense-categories.controller.js';
import { ExpensesController } from './expenses.controller.js';
import { ExpenseOperationsService } from './expense-operations.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [ExpenseCategoriesController, ExpensesController],
  providers: [{ provide: ExpenseCategoryManagementService,
    useFactory: (database: RuntimeDatabase) => new ExpenseCategoryManagementService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }, { provide: ExpenseOperationsService,
    useFactory: (database: RuntimeDatabase) => new ExpenseOperationsService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }],
})
export class ExpensesModule {}
