import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { InventoryIncidentService } from './inventory-incident.service.js';
import { InventoryAdjustmentService } from './inventory-adjustment.service.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryTransferService } from './inventory-transfer.service.js';
import { InventoryReadService } from './inventory-read.service.js';
import { StockThresholdService } from './stock-threshold.service.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [InventoryController],
  providers: [
    { provide:InventoryIncidentService,useFactory:(database:RuntimeDatabase)=>new InventoryIncidentService(new TenantTransaction(database.pool)),inject:[RuntimeDatabase] },
    { provide: InventoryAdjustmentService,
      useFactory: (database: RuntimeDatabase) => new InventoryAdjustmentService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase] },
    { provide: StockThresholdService,
      useFactory: (database: RuntimeDatabase) => new StockThresholdService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase] },
    { provide: InventoryTransferService,
      useFactory: (database: RuntimeDatabase) => new InventoryTransferService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase] },
    { provide: InventoryReadService,
      useFactory: (database: RuntimeDatabase) => new InventoryReadService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase] },
  ],
})
export class InventoryModule {}
