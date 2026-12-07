import {
  fullSync,
  heartbeat,
  isPolicyMetaPresent,
  type FullSyncResult,
  type PolicyLimits,
  type PolicyRedis,
  type PrismaClient,
} from '@apihub/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { WorkerConfig } from '../config.js';
import type { WorkerMetrics } from '../metrics.js';
import { CONFIG, METRICS, POLICY_REDIS, PRISMA } from '../tokens.js';

/** Nilai `writer` di `policy:meta` (ADR-003 §4). */
export const POLICY_WRITER = 'worker';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Penjaga `policy:meta` (ADR-003 §4): sinkron penuh bila meta hilang (Redis kosong atau baru),
 * dan heartbeat yang hanya menyegarkan meta yang sudah ada setelah PostgreSQL menjawab.
 */
@Injectable()
export class PolicySync {
  private readonly logger = new Logger(PolicySync.name);
  private readonly limits: PolicyLimits;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(POLICY_REDIS) private readonly redis: PolicyRedis,
    @Inject(METRICS) private readonly metrics: WorkerMetrics,
    @Inject(CONFIG) config: WorkerConfig,
  ) {
    this.limits = {
      perMinute: config.POLICY_DEFAULT_PER_MINUTE,
      perDay: config.POLICY_DEFAULT_PER_DAY,
    };
  }

  /** `null` bila meta masih ada; selain itu hasil sinkron penuh. Galat dilempar ke penjadwal. */
  async ensureMeta(): Promise<FullSyncResult | null> {
    if (await isPolicyMetaPresent(this.redis)) return null;
    this.logger.warn('policy:meta tidak ada; menjalankan sinkron penuh.');
    let result: FullSyncResult;
    try {
      result = await fullSync(this.prisma, this.redis, {
        limits: this.limits,
        writer: POLICY_WRITER,
        onClientError: (clientId, error) =>
          this.logger.error(
            `Snapshot ${clientId} tidak dapat dikompilasi; client tetap ditolak: ${errorMessage(error)}`,
          ),
      });
    } catch (error) {
      this.metrics.fullSyncs.inc({ outcome: 'failed' });
      throw error;
    }
    this.metrics.fullSyncs.inc({ outcome: result.status });
    if (result.status === 'completed') {
      // Snapshot yang sudah ditulis jalur cepat atau relay outbox dengan generation sama dilewati.
      const failed = result.failedClientIds.length;
      this.logger.log(
        `Sinkron penuh selesai: ${result.clients} client, ${result.written} ditulis, ` +
          `${result.clients - result.written - failed} sudah mutakhir, ${failed} gagal.`,
      );
    }
    return result;
  }

  async beat(now: Date = new Date()): Promise<void> {
    try {
      const outcome = await heartbeat(this.prisma, this.redis, POLICY_WRITER, now);
      this.metrics.heartbeats.inc({ outcome });
    } catch (error) {
      this.metrics.heartbeats.inc({ outcome: 'failure' });
      this.logger.warn(`Heartbeat policy:meta gagal: ${errorMessage(error)}`);
    }
  }
}
