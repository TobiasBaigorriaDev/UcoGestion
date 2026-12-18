import { Module } from '@nestjs/common';

import { RuntimeDatabase, RuntimeDatabaseModule } from '../../database/runtime-database.js';
import { TenantTransaction } from '../../database/tenant-transaction.js';
import { MetricsService } from '../../core/observability/metrics.service.js';
import { DeviceAuthorizationService } from '../cash/index.js';
import { ConfigurationBarrierController } from './configuration-barrier.controller.js';
import { DeviceAuthorizationController } from './device-authorization.controller.js';
import { OfflineBootstrapController } from './offline-bootstrap.controller.js';
import { OfflineDeliveryController } from './offline-delivery.controller.js';
import { OfflineDeliveryService } from './offline-delivery.service.js';
import { DeviceCertificate } from '../../core/security/device-certificate.js';
import { HistoricalDeliveryIngestion } from './historical-delivery-ingestion.js';
import { HistoricalEnvelopeValidator } from './historical-envelope-validator.js';
import { loadOfflineAckKey, loadOfflineKeys } from './offline-key-custody.js';

@Module({
  imports: [RuntimeDatabaseModule],
  controllers: [ConfigurationBarrierController,DeviceAuthorizationController, OfflineBootstrapController, OfflineDeliveryController],
  providers: [{ provide: TenantTransaction,
    useFactory: (database: RuntimeDatabase) => new TenantTransaction(database.pool), inject: [RuntimeDatabase] },
  { provide: OfflineDeliveryService, useFactory: (database: RuntimeDatabase, metrics: MetricsService) => new OfflineDeliveryService(database.pool, () => {
    const keys = loadOfflineKeys();
    const secret = process.env.DEVICE_CERTIFICATE_KEY ?? '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error('Device certificate custody unavailable.');
    return { certificates: new DeviceCertificate(Buffer.from(secret,'base64url')), signingKey: keys.signingKey,
      keyId: keys.signer.keyId, rateLimitPepper: secret };
  }, () => new URL(process.env.UCONEXT_PUBLIC_API_ORIGIN ?? 'http://localhost:3000').origin,
  { deliver: (certificate,envelopes) => {
    const secret=process.env.DEVICE_CERTIFICATE_KEY ?? '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error('Device certificate custody unavailable.');
    return new HistoricalDeliveryIngestion(new TenantTransaction(database.pool),
      new HistoricalEnvelopeValidator(new DeviceCertificate(Buffer.from(secret,'base64url')),loadOfflineKeys().ingestion),
      loadOfflineAckKey, result => metrics.recordSyncResult(result)).deliver(certificate,envelopes);
  } }), inject: [RuntimeDatabase, MetricsService] },
  { provide: DeviceAuthorizationService,
    useFactory: (database: RuntimeDatabase) => new DeviceAuthorizationService(new TenantTransaction(database.pool)),
    inject: [RuntimeDatabase] }],
})
export class OfflineSyncModule {}
