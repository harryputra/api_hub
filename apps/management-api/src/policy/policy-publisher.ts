import {
  heartbeat,
  refreshClientPolicy,
  type PolicyLimits,
  type PolicyRedis,
  type PrismaClient,
} from '@apihub/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ManagementConfig } from '../config.js';
import type { ManagementMetrics } from '../metrics.js';
import { CONFIG, METRICS, POLICY_REDIS, PRISMA } from '../tokens.js';

/** Nilai `writer` di `policy:meta` (ADR-003 §4). */
export const POLICY_WRITER = 'management-api';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Penerbit kebijakan Management API (ADR-003): jalur cepat setelah transaksi commit dan heartbeat
 * `policy:meta`. Jalur cepat boleh gagal karena event outbox di transaksi yang sama menjamin Worker
 * menerbitkan ulang snapshot.
 */
@Injectable()
export class PolicyPublisher {
  private readonly logger = new Logger(PolicyPublisher.name);
  private readonly limits: PolicyLimits;
  private timer: NodeJS.Timeout | undefined;
  private inFlight: Promise<void> | undefined;
  private stopped = true;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(POLICY_REDIS) private readonly redis: PolicyRedis,
    @Inject(METRICS) private readonly metrics: ManagementMetrics,
    @Inject(CONFIG) private readonly config: ManagementConfig,
  ) {
    this.limits = {
      perMinute: config.POLICY_DEFAULT_PER_MINUTE,
      perDay: config.POLICY_DEFAULT_PER_DAY,
    };
  }

  /** Jalur cepat: snapshot client diterbitkan ulang segera setelah perubahan grant commit. */
  async publishAfterCommit(clientId: string | null): Promise<void> {
    if (!clientId) return;
    try {
      await refreshClientPolicy(this.prisma, this.redis, clientId, { limits: this.limits });
    } catch (error) {
      this.metrics.fastPathFailures.inc();
      this.logger.warn(
        `Jalur cepat snapshot ${clientId} gagal; Worker menyusul lewat outbox: ${errorMessage(error)}`,
      );
    }
  }

  /** Satu heartbeat: hanya bila PostgreSQL menjawab, dan hanya menyegarkan meta yang sudah ada. */
  async beat(now: Date = new Date()): Promise<void> {
    try {
      const outcome = await heartbeat(this.prisma, this.redis, POLICY_WRITER, now);
      this.metrics.heartbeats.inc({ outcome });
      if (outcome === 'meta_missing')
        this.logger.warn('policy:meta belum ada; menunggu sinkron penuh oleh Worker.');
    } catch (error) {
      this.metrics.heartbeats.inc({ outcome: 'failure' });
      this.logger.warn(`Heartbeat policy:meta gagal: ${errorMessage(error)}`);
    }
  }

  /** Heartbeat pertama segera, lalu tiap `HEARTBEAT_INTERVAL_MS`; putaran tidak pernah tumpang tindih. */
  startHeartbeat(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }

  async stopHeartbeat(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.inFlight;
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.inFlight = this.beat().finally(() => {
        this.inFlight = undefined;
        this.schedule(this.config.HEARTBEAT_INTERVAL_MS);
      });
    }, delayMs);
    this.timer.unref();
  }
}
