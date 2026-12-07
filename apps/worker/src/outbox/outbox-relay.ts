import {
  claimDueOutboxEvents,
  DEFAULT_OUTBOX_BACKOFF,
  isOutboxEventType,
  markOutboxDead,
  markOutboxFailed,
  markOutboxPublished,
  oldestPendingOutboxAgeSeconds,
  refreshClientPolicy,
  type BackoffPolicy,
  type ClaimedOutboxEvent,
  type DbClient,
  type PolicyLimits,
  type PolicyRedis,
  type PrismaClient,
} from '@apihub/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { WorkerConfig } from '../config.js';
import type { WorkerMetrics } from '../metrics.js';
import { CONFIG, METRICS, POLICY_REDIS, PRISMA } from '../tokens.js';

/** Event yang tidak akan berhasil walau diulang (tipe atau payload tidak dikenal): langsung mati. */
export class UnprocessableEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnprocessableEventError';
  }
}

const MAX_CLIENT_ID_LENGTH = 255;
/** Batas putaran per tick agar penghentian dan tugas lain tetap mendapat giliran. */
const MAX_BATCHES_PER_TICK = 20;
const RELAY_TRANSACTION_TIMEOUT_MS = 60_000;

/**
 * `client_id` yang snapshot-nya harus diterbitkan ulang. `null` bila environment belum punya
 * client (tidak ada yang diterbitkan). Semua tipe event R0 memuat `client_id` di payload.
 */
export function eventClientId(
  event: Pick<ClaimedOutboxEvent, 'eventType' | 'payload'>,
): string | null {
  if (!isOutboxEventType(event.eventType)) {
    throw new UnprocessableEventError(`Tipe event tidak dikenal: ${event.eventType.slice(0, 64)}`);
  }
  const payload = event.payload;
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new UnprocessableEventError('Payload event bukan objek JSON.');
  }
  const clientId = (payload as Record<string, unknown>)['client_id'];
  if (clientId === null || clientId === undefined) return null;
  if (
    typeof clientId !== 'string' ||
    clientId.length === 0 ||
    clientId.length > MAX_CLIENT_ID_LENGTH
  ) {
    throw new UnprocessableEventError('client_id pada payload event tidak valid.');
  }
  return clientId;
}

export type RelayOutcome = 'published' | 'retry' | 'dead';

export interface RelayedEvent {
  readonly id: bigint;
  readonly eventType: string;
  readonly outcome: RelayOutcome;
  readonly error?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Outbox relay (SDD §5.3, ADR-003 jalur terjamin): event diklaim dengan `FOR UPDATE SKIP LOCKED`,
 * snapshot client dikompilasi ulang dari kondisi terkini lalu ditulis bersyarat, dan event ditandai
 * dalam transaksi yang sama. Pemrosesan *at-least-once*; penulisan snapshot idempoten.
 */
@Injectable()
export class OutboxRelay {
  private readonly logger = new Logger(OutboxRelay.name);
  private readonly backoff: BackoffPolicy;
  private readonly limits: PolicyLimits;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(POLICY_REDIS) private readonly redis: PolicyRedis,
    @Inject(METRICS) private readonly metrics: WorkerMetrics,
    @Inject(CONFIG) private readonly config: WorkerConfig,
  ) {
    this.backoff = { ...DEFAULT_OUTBOX_BACKOFF, maxAttempts: config.OUTBOX_MAX_ATTEMPTS };
    this.limits = {
      perMinute: config.POLICY_DEFAULT_PER_MINUTE,
      perDay: config.POLICY_DEFAULT_PER_DAY,
    };
  }

  /** Satu tick: proses batch sampai antrean jatuh tempo habis (dibatasi), lalu perbarui gauge. */
  async drain(): Promise<void> {
    for (let batch = 0; batch < MAX_BATCHES_PER_TICK; batch += 1) {
      const relayed = await this.relayBatch();
      if (relayed.length < this.config.OUTBOX_BATCH_SIZE) break;
    }
    this.metrics.outboxOldestPending.set(await oldestPendingOutboxAgeSeconds(this.prisma));
  }

  /** Satu batch dalam satu transaksi. Metrik dan log dicatat setelah commit. */
  async relayBatch(): Promise<RelayedEvent[]> {
    const relayed = await this.prisma.$transaction(
      async (tx) => {
        const events = await claimDueOutboxEvents(tx, this.config.OUTBOX_BATCH_SIZE, new Date());
        const refreshed = new Set<string>();
        const results: RelayedEvent[] = [];
        for (const event of events) results.push(await this.process(tx, event, refreshed));
        return results;
      },
      { timeout: RELAY_TRANSACTION_TIMEOUT_MS, maxWait: 5_000 },
    );
    for (const event of relayed) this.record(event);
    return relayed;
  }

  private async process(
    tx: DbClient,
    event: ClaimedOutboxEvent,
    refreshed: Set<string>,
  ): Promise<RelayedEvent> {
    const base = { id: event.id, eventType: event.eventType };
    try {
      const clientId = eventClientId(event);
      // Snapshot dibaca setelah klaim, jadi sudah mencakup semua event client ini di batch yang sama.
      if (clientId && !refreshed.has(clientId)) {
        await refreshClientPolicy(this.prisma, this.redis, clientId, { limits: this.limits });
        refreshed.add(clientId);
      }
      await markOutboxPublished(tx, event.id, new Date());
      return { ...base, outcome: 'published' };
    } catch (error) {
      const message = errorMessage(error);
      if (error instanceof UnprocessableEventError) {
        await markOutboxDead(tx, event, message, new Date());
        return { ...base, outcome: 'dead', error: message };
      }
      const outcome = await markOutboxFailed(tx, event, message, new Date(), this.backoff);
      return { ...base, outcome, error: message };
    }
  }

  private record(event: RelayedEvent): void {
    const eventType = isOutboxEventType(event.eventType) ? event.eventType : 'unknown';
    this.metrics.outboxProcessed.inc({ event_type: eventType, outcome: event.outcome });
    if (event.outcome === 'dead') {
      this.metrics.outboxDead.inc({ event_type: eventType });
      this.logger.error(`Event outbox ${event.id} (${eventType}) mati: ${event.error ?? '-'}`);
    } else if (event.outcome === 'retry') {
      this.logger.warn(
        `Event outbox ${event.id} (${eventType}) gagal, dijadwalkan ulang: ${event.error ?? '-'}`,
      );
    }
  }
}
