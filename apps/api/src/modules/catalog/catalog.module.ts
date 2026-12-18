import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { CatalogCategoryManagementService } from './catalog-category-management.service.js';
import { CatalogItemCreationService } from './catalog-item-creation.service.js';
import { CatalogItemEditService } from './catalog-item-edit.service.js';
import { CatalogItemManagementController } from './catalog-item-management.controller.js';
import { CatalogItemLifecycleService } from './catalog-item-lifecycle.service.js';
import { CatalogLifecycleController } from './catalog-lifecycle.controller.js';
import { CatalogReadController } from './catalog-read.controller.js';
import { CatalogReadService } from './catalog-read.service.js';
import { CatalogPriceService } from './catalog-price.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [CatalogLifecycleController, CatalogReadController, CatalogItemManagementController],
  providers: [
    { provide: CatalogReadService, useFactory: (database: RuntimeDatabase) => new CatalogReadService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
    { provide: CatalogItemCreationService, useFactory: (database: RuntimeDatabase) => new CatalogItemCreationService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
    { provide: CatalogItemEditService, useFactory: (database: RuntimeDatabase) => new CatalogItemEditService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
    { provide: CatalogPriceService, useFactory: (database: RuntimeDatabase) => new CatalogPriceService(new TenantTransaction(database.pool)), inject: [RuntimeDatabase] },
    {
      provide: CatalogItemLifecycleService,
      useFactory: (database: RuntimeDatabase) =>
        new CatalogItemLifecycleService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
    {
      provide: CatalogCategoryManagementService,
      useFactory: (database: RuntimeDatabase) =>
        new CatalogCategoryManagementService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
  ],
})
export class CatalogModule {}
