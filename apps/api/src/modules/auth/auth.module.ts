import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { resolveRateLimitPepper } from '../../core/security/runtime-secrets.js';
import { AuthController } from './auth.controller.js';
import { CsrfService } from './csrf.service.js';
import { LoginService } from './login.service.js';
import { PasswordResetRequestService } from './password-reset-request.service.js';
import { PasswordResetConsumeService } from './password-reset-consume.service.js';
import { PostgresRateLimitService } from './postgres-rate-limit.service.js';
import { SessionAuthenticationService } from './session-authentication.service.js';
import { SessionRevocationService } from './session-revocation.service.js';
import { RequestIntegrityGuard } from './request-integrity.guard.js';
import { TenantAccessGuard } from './tenant-access.guard.js';
import { TenantMembershipService } from './tenant-membership.service.js';
import { ExistingAccountInvitationAcceptanceService, NewAccountInvitationAcceptanceService } from '../users/index.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [AuthController],
  providers: [
    {
      provide: PostgresRateLimitService,
      useFactory: (database: RuntimeDatabase) => new PostgresRateLimitService(database.pool, {
        limits: { INVITATION: 5, LOGIN: 10, PASSWORD_RESET: 5 },
        pepper: resolveRateLimitPepper(),
        windowSeconds: 900,
      }),
      inject: [RuntimeDatabase],
    },
    {
      provide: LoginService,
      useFactory: (database: RuntimeDatabase, rateLimits: PostgresRateLimitService) =>
        new LoginService(database.pool, rateLimits),
      inject: [RuntimeDatabase, PostgresRateLimitService],
    },
    {
      provide: PasswordResetRequestService,
      useFactory: (database: RuntimeDatabase, rateLimits: PostgresRateLimitService) =>
        new PasswordResetRequestService(database.pool, rateLimits),
      inject: [RuntimeDatabase, PostgresRateLimitService],
    },
    {
      provide: PasswordResetConsumeService,
      useFactory: (database: RuntimeDatabase) => new PasswordResetConsumeService(database.pool),
      inject: [RuntimeDatabase],
    },
    { provide: ExistingAccountInvitationAcceptanceService, useFactory: (database: RuntimeDatabase) => new ExistingAccountInvitationAcceptanceService(database.pool), inject: [RuntimeDatabase] },
    { provide: NewAccountInvitationAcceptanceService, useFactory: (database: RuntimeDatabase) => new NewAccountInvitationAcceptanceService(database.pool), inject: [RuntimeDatabase] },
    {
      provide: SessionAuthenticationService,
      useFactory: (database: RuntimeDatabase) => new SessionAuthenticationService(database.pool),
      inject: [RuntimeDatabase],
    },
    {
      provide: TenantMembershipService,
      useFactory: (database: RuntimeDatabase) => new TenantMembershipService(database.pool),
      inject: [RuntimeDatabase],
    },
    {
      provide: SessionRevocationService,
      useFactory: (database: RuntimeDatabase) => new SessionRevocationService(database.pool),
      inject: [RuntimeDatabase],
    },
    {
      provide: CsrfService,
      useFactory: (database: RuntimeDatabase) => new CsrfService(database.pool),
      inject: [RuntimeDatabase],
    },
    { provide: APP_GUARD, useClass: TenantAccessGuard },
    { provide: APP_GUARD, useClass: RequestIntegrityGuard },
  ],
  exports: [CsrfService, SessionAuthenticationService, SessionRevocationService, TenantMembershipService],
})
export class AuthModule {}
