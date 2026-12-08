import { startMetricsServer } from '@apihub/observability';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Server } from 'node:http';
import type { ManagementConfig } from './config.js';
import type { ManagementMetrics } from './metrics.js';
import { PolicyPublisher } from './policy/policy-publisher.js';
import type { ManagementRuntime } from './runtime.js';
import { CONFIG, METRICS, RUNTIME } from './tokens.js';

/**
 * Urutan hidup proses: server metrik internal dan heartbeat mulai setelah aplikasi siap; saat
 * berhenti heartbeat dihentikan lebih dulu, baru koneksi PostgreSQL dan Redis ditutup.
 */
@Injectable()
export class RuntimeLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  private metricsServer: Server | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: ManagementConfig,
    @Inject(METRICS) private readonly metrics: ManagementMetrics,
    @Inject(RUNTIME) private readonly runtime: ManagementRuntime,
    @Inject(PolicyPublisher) private readonly publisher: PolicyPublisher,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.metricsServer = await startMetricsServer(
      this.metrics.registry,
      this.config.METRICS_PORT,
      this.config.METRICS_HOST,
    );
    this.publisher.startHeartbeat();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.publisher.stopHeartbeat();
    const server = this.metricsServer;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await this.runtime.close();
  }
}
