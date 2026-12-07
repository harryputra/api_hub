import { startMetricsServer } from '@apihub/observability';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import type { Server } from 'node:http';
import type { ResilientSourceClient } from './adapters/resilient-source.js';
import type { DataServiceConfig } from './config.js';
import type { DataServiceDependencies } from './dependencies.js';
import type { DataServiceMetrics } from './metrics.js';
import { PolicyResolver } from './policy/policy-resolver.js';
import { CONFIG, METRICS, PUBLICATION_SOURCE, RUNTIME_RESOURCES } from './tokens.js';

const JWKS_RETRY_MS = 10_000;

/**
 * Menyambungkan invalidasi ke resolver, memuat JWKS sejak awal agar health siap tanpa menunggu
 * request pertama, menjalankan server metrik internal, dan menutup semua koneksi saat berhenti.
 */
@Injectable()
export class RuntimeLifecycle
  implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(RuntimeLifecycle.name);
  private jwksTimer: NodeJS.Timeout | undefined;
  private metricsServer: Server | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: DataServiceConfig,
    @Inject(METRICS) private readonly metrics: DataServiceMetrics,
    @Inject(RUNTIME_RESOURCES) private readonly dependencies: DataServiceDependencies,
    @Inject(PolicyResolver) private readonly resolver: PolicyResolver,
    @Inject(PUBLICATION_SOURCE) private readonly publicationSource: ResilientSourceClient,
  ) {}

  onModuleInit(): void {
    this.dependencies.onInvalidation((target) => this.resolver.invalidate(target));
    this.loadJwks();
  }

  async onApplicationBootstrap(): Promise<void> {
    this.metricsServer = await startMetricsServer(
      this.metrics.registry,
      this.config.METRICS_PORT,
      this.config.METRICS_HOST,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    clearTimeout(this.jwksTimer);
    this.publicationSource.shutdown();
    const server = this.metricsServer;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await this.dependencies.close();
  }

  private loadJwks(): void {
    const keys = this.dependencies.tokenKeys;
    if (keys.isLoaded()) return;
    keys.refresh().then(
      () => this.logger.log('JWKS termuat'),
      (error: unknown) => {
        this.logger.warn(
          `JWKS belum dapat dimuat, dicoba lagi: ${error instanceof Error ? error.message : String(error)}`,
        );
        this.jwksTimer = setTimeout(() => this.loadJwks(), JWKS_RETRY_MS);
        this.jwksTimer.unref();
      },
    );
  }
}
