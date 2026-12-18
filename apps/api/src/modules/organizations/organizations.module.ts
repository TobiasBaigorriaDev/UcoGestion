import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/index.js';
import { GlobalMembershipDiscoveryService } from './global-membership-discovery.service.js';
import { OrganizationsController } from './organizations.controller.js';
import { OrganizationProfileService } from './organization-profile.service.js';
import { OrganizationTimezoneService } from './organization-timezone.service.js';
import { OrganizationCurrencyChangeService } from './organization-currency-change.service.js';
import { OrganizationSettingsService } from './organization-settings.service.js';
import { PaymentMethodSettingsService } from './payment-method-settings.service.js';
import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';

@Module({
  imports: [RuntimeDatabaseModule, AuthModule],
  controllers: [OrganizationsController],
  providers: [
    {
      provide: GlobalMembershipDiscoveryService,
      useFactory: (database: RuntimeDatabase) => new GlobalMembershipDiscoveryService(database.pool),
      inject: [RuntimeDatabase],
    },
    {
      provide: OrganizationProfileService,
      useFactory: (database: RuntimeDatabase) =>
        new OrganizationProfileService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
    {
      provide: OrganizationTimezoneService,
      useFactory: (database: RuntimeDatabase) =>
        new OrganizationTimezoneService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
    {
      provide: OrganizationCurrencyChangeService,
      useFactory: (database: RuntimeDatabase) =>
        new OrganizationCurrencyChangeService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
    {
      provide: OrganizationSettingsService,
      useFactory: (database: RuntimeDatabase) =>
        new OrganizationSettingsService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
    {
      provide: PaymentMethodSettingsService,
      useFactory: (database: RuntimeDatabase) =>
        new PaymentMethodSettingsService(new TenantTransaction(database.pool)),
      inject: [RuntimeDatabase],
    },
  ],
})
export class OrganizationsModule {}
