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
/** Sama dengan interval scrape Prometheus; umur meta di antara dua pembacaan dihitung saat scrape. */
const META_PROBE_MS = 15_000;

/** `refreshed_at` yang tidak terbaca diperlakukan sama dengan kunci hilang, seperti `evaluateMeta`. */
export function policyMetaReading(
  meta: Readonly<Record<string, string>> | null,
): { readonly refreshedAt: number; readonly writer: string } | null {
  const refreshedAt = meta?.['refreshed_at'] ? Date.parse(meta['refreshed_at']) : Number.NaN;
  if (!meta || Number.isNaN(refreshedAt)) return null;
  return { refreshedAt, writer: meta['writer'] ?? '' };
}

/**
 * Menyambungkan invalidasi ke resolver, memuat JWKS sejak awal agar health siap tanpa menunggu
 * request pertama, membaca `policy:meta` berkala untuk metrik umur heartbeat (juga saat tidak ada
 * trafik), menjalankan server metrik internal, dan menutup semua koneksi saat berhenti.
 */
@Injectable()
export class RuntimeLifecycle
  implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(RuntimeLifecycle.name);
  private jwksTimer: NodeJS.Timeout | undefined;
  private metaTimer: NodeJS.Timeout | undefined;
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
    this.probePolicyMeta();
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
    clearTimeout(this.metaTimer);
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

  /** Galat Redis tidak mengubah metrik: alert RedisDown yang menangani, umur terus bertambah. */
  private probePolicyMeta(): void {
    this.dependencies.policyStore.readGlobal().then(
      (global) => this.metrics.recordPolicyMeta(policyMetaReading(global.meta)),
      (error: unknown) =>
        this.logger.debug(
          `policy:meta tidak terbaca untuk metrik: ${error instanceof Error ? error.message : String(error)}`,
        ),
    );
    this.metaTimer = setTimeout(() => this.probePolicyMeta(), META_PROBE_MS);
    this.metaTimer.unref();
  }
}
