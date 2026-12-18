import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { InvitationCreationService } from './invitation-creation.service.js';
import { InvitationRevocationService } from './invitation-revocation.service.js';
import { InvitationResendService } from './invitation-resend.service.js';
import { MembershipAdministrationService } from './membership-administration.service.js';
import { UserManagementReadService } from './user-management-read.service.js';
import { UsersController } from './users.controller.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [UsersController],
  providers: [
    ...[UserManagementReadService, InvitationCreationService, InvitationRevocationService, InvitationResendService, MembershipAdministrationService].map((service) => ({
      provide: service, useFactory: (database: RuntimeDatabase) => new service(new TenantTransaction(database.pool)), inject: [RuntimeDatabase],
    })),
  ],
})
export class UsersModule {}
