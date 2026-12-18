import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { CashController } from './cash.controller.js';
import { CashOperationsService } from './cash-operations.service.js';
import { CashCloseService } from './cash-close.service.js';
import { CashDifferenceReviewService } from './cash-difference-review.service.js';
import { ExceptionalCashCloseService } from './exceptional-cash-close.service.js';
import { LateCashReviewService } from './late-cash-review.service.js';
import { CashWorkspaceService } from './cash-workspace.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [CashController],
  providers: [{ provide: CashOperationsService,
    useFactory: (database: RuntimeDatabase) => new CashOperationsService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }, { provide: CashCloseService,
    useFactory: (database: RuntimeDatabase) => new CashCloseService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }, { provide: CashDifferenceReviewService,
    useFactory: (database: RuntimeDatabase) => new CashDifferenceReviewService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }, { provide: ExceptionalCashCloseService,
    useFactory: (database: RuntimeDatabase) => new ExceptionalCashCloseService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }, { provide: LateCashReviewService,
    useFactory: (database: RuntimeDatabase) => new LateCashReviewService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }, { provide: CashWorkspaceService,
    useFactory: (database: RuntimeDatabase) => new CashWorkspaceService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }],
})
export class CashModule {}
