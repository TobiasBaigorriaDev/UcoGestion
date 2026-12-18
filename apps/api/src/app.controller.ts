import { Controller, Get, Header, Req, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';

import { MetricsService } from './core/observability/metrics.service.js';
import { bearerMatches, resolveMetricsToken } from './core/security/runtime-secrets.js';
import { DatabaseReadinessService } from './database-readiness.service.js';
import { PublicRoute } from './modules/auth/public-route.decorator.js';

@Controller()
@PublicRoute()
export class AppController {
  private readonly metricsToken = resolveMetricsToken();

  constructor(
    private readonly databaseReadiness: DatabaseReadinessService,
    private readonly metrics: MetricsService,
  ) {}

  @Get()
  getDescriptor() {
    return {
      service: 'uconext-api',
      version: 'v1',
    };
  }

  @Get('health/live')
  getLiveness() {
    return { status: 'live' };
  }

  @Get('health/ready')
  async getReadiness() {
    const ready = await this.databaseReadiness.isReady();
    this.metrics.recordDatabaseReadiness(ready);
    if (!ready) {
      throw new ServiceUnavailableException('PostgreSQL is not ready');
    }

    return {
      database: 'ready',
      status: 'ready',
    };
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async getMetrics(@Req() request: { readonly headers: { readonly authorization?: string } }): Promise<string> {
    if (this.metricsToken !== undefined && !bearerMatches(request.headers.authorization, this.metricsToken)) {
      throw new UnauthorizedException({
        code: 'METRICS_CREDENTIAL_INVALID',
        title: 'Credencial técnica inválida',
        detail: 'Las métricas requieren la credencial de monitoreo.',
      });
    }
    this.metrics.recordDatabaseReadiness(await this.databaseReadiness.isReady());
    return this.metrics.render();
  }
}
