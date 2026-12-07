import { startMetricsServer } from '@apihub/observability';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Server } from 'node:http';
import type { WorkerConfig } from './config.js';
import type { WorkerMetrics } from './metrics.js';
import { OutboxRelay } from './outbox/outbox-relay.js';
import { PeriodicTask } from './periodic-task.js';
import { PolicySync } from './policy/policy-sync.js';
import type { WorkerRuntime } from './runtime.js';
import { CONFIG, METRICS, RUNTIME } from './tokens.js';

/**
 * Menjalankan job R0 (SDD §5.3): `outbox-relay` tiap 1 detik, penjaga `policy:meta` (sinkron
 * penuh bila hilang), dan `policy-heartbeat` tiap 60 detik. Saat berhenti job dihentikan dan
 * ditunggu selesai, baru koneksi ditutup.
 */
@Injectable()
export class WorkerLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerLifecycle.name);
  private readonly tasks: readonly PeriodicTask[];
  private metricsServer: Server | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: WorkerConfig,
    @Inject(METRICS) private readonly metrics: WorkerMetrics,
    @Inject(RUNTIME) private readonly runtime: WorkerRuntime,
    @Inject(OutboxRelay) relay: OutboxRelay,
    @Inject(PolicySync) sync: PolicySync,
  ) {
    const onError = (task: string, error: unknown) =>
      this.logger.error(
        `Job ${task} gagal: ${error instanceof Error ? error.message : String(error)}`,
      );
    this.tasks = [
      new PeriodicTask(
        'policy-meta',
        config.META_CHECK_INTERVAL_MS,
        () => sync.ensureMeta().then(() => undefined),
        onError,
      ),
      new PeriodicTask(
        'outbox-relay',
        config.OUTBOX_POLL_INTERVAL_MS,
        () => relay.drain(),
        onError,
      ),
      new PeriodicTask(
        'policy-heartbeat',
        config.HEARTBEAT_INTERVAL_MS,
        () => sync.beat(),
        onError,
      ),
    ];
  }

  async onApplicationBootstrap(): Promise<void> {
    this.metricsServer = await startMetricsServer(
      this.metrics.registry,
      this.config.METRICS_PORT,
      this.config.METRICS_HOST,
    );
    for (const task of this.tasks) task.start();
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all(this.tasks.map((task) => task.stop()));
    const server = this.metricsServer;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await this.runtime.close();
  }
}
