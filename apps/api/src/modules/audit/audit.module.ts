import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { AuditController } from './audit.controller.js';
import { AuditQueryService } from './audit-query.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [AuditController],
  providers: [{ provide: AuditQueryService,
    useFactory: (database: RuntimeDatabase) => new AuditQueryService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }],
})
export class AuditModule {}
