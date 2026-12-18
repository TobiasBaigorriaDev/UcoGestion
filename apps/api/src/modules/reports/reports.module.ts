import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { objectStorageOptionsFromEnvironment, S3ObjectStorage } from '../../core/objects/s3-object-storage.js';
import { ReportExportService } from './report-export.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [ReportsController],
  providers: [{ provide: ReportsService,
    useFactory: (database: RuntimeDatabase) =>
      new ReportsService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] },
  { provide: ReportExportService,
    useFactory: (database: RuntimeDatabase, reports: ReportsService) =>
      new ReportExportService(new TenantTransaction(database.pool), reports,
        new S3ObjectStorage(objectStorageOptionsFromEnvironment())),
    inject: [RuntimeDatabase, ReportsService] }],
})
export class ReportsModule {}
