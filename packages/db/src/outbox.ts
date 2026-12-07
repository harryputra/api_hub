import type { DbClient, Prisma } from './client.js';

/** Event outbox yang diproduksi R0 (SDD §7.5). Handler Worker wajib idempoten. */
export const OUTBOX_EVENT_TYPES = [
  'grant.created',
  'grant.status_changed',
  'credential.status_changed',
  'credential.rotation_requested',
] as const;
export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[number];

export function isOutboxEventType(value: string): value is OutboxEventType {
  return (OUTBOX_EVENT_TYPES as readonly string[]).includes(value);
}

export type OutboxAggregateType = 'grant' | 'oauth_client';

export interface OutboxEventInput {
  readonly aggregateType: OutboxAggregateType;
  readonly aggregateId: string;
  readonly eventType: OutboxEventType;
  /** Tanpa secret dan data pribadi. Field hanya ditambah, tidak pernah diubah maknanya. */
  readonly payload: Prisma.InputJsonObject;
  readonly occurredAt?: Date;
}

/** Menambah event outbox; panggil di transaksi yang sama dengan perubahan datanya. */
export async function enqueueOutbox(db: DbClient, event: OutboxEventInput): Promise<bigint> {
  const now = event.occurredAt ?? new Date();
  const created = await db.outboxEvent.create({
    data: {
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      eventType: event.eventType,
      payload: event.payload,
      occurredAt: now,
      nextAttemptAt: now,
    },
    select: { id: true },
  });
  return created.id;
}

export interface ClaimedOutboxEvent {
  readonly id: bigint;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly payload: unknown;
  readonly attempts: number;
  readonly occurredAt: Date;
}

/**
 * Mengambil event jatuh tempo dengan `FOR UPDATE SKIP LOCKED` sehingga beberapa replika Worker
 * tidak memproses event yang sama bersamaan. Harus dipanggil di dalam transaksi interaktif;
 * kunci baris dilepas saat transaksi selesai.
 */
export async function claimDueOutboxEvents(
  tx: DbClient,
  limit: number,
  now: Date = new Date(),
): Promise<ClaimedOutboxEvent[]> {
  return tx.$queryRaw<ClaimedOutboxEvent[]>`
    SELECT id,
           aggregate_type AS "aggregateType",
           aggregate_id::text AS "aggregateId",
           event_type AS "eventType",
           payload,
           attempts::int AS attempts,
           occurred_at AS "occurredAt"
    FROM outbox_events
    WHERE published_at IS NULL AND dead_at IS NULL AND next_attempt_at <= ${now}
    ORDER BY id
    LIMIT ${limit}
    FOR UPDATE SKIP LOCKED`;
}

export async function markOutboxPublished(
  tx: DbClient,
  id: bigint,
  now: Date = new Date(),
): Promise<void> {
  await tx.outboxEvent.update({ where: { id }, data: { publishedAt: now, lastError: null } });
}

export interface BackoffPolicy {
  /** Percobaan ke-n yang gagal menjadikan event mati (SDD §5.3: 8). */
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

export const DEFAULT_OUTBOX_BACKOFF: BackoffPolicy = {
  maxAttempts: 8,
  baseDelayMs: 1_000,
  maxDelayMs: 5 * 60_000,
};

/**
 * Backoff eksponensial dengan *equal jitter*: separuh tunda tetap, separuh acak, agar replika
 * yang gagal bersamaan tidak mencoba ulang serentak.
 */
export function computeBackoffMs(
  attempt: number,
  policy: BackoffPolicy = DEFAULT_OUTBOX_BACKOFF,
  random: () => number = Math.random,
): number {
  const exponent = Math.max(0, attempt - 1);
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** exponent);
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}

const MAX_ERROR_LENGTH = 1_000;

function truncateError(message: string): string {
  return message.length > MAX_ERROR_LENGTH ? message.slice(0, MAX_ERROR_LENGTH) : message;
}

export type OutboxFailureOutcome = 'retry' | 'dead';

/** Mencatat kegagalan: jadwal ulang dengan backoff, atau tandai mati setelah batas percobaan. */
export async function markOutboxFailed(
  tx: DbClient,
  event: Pick<ClaimedOutboxEvent, 'id' | 'attempts'>,
  errorMessage: string,
  now: Date = new Date(),
  policy: BackoffPolicy = DEFAULT_OUTBOX_BACKOFF,
  random: () => number = Math.random,
): Promise<OutboxFailureOutcome> {
  const attempts = event.attempts + 1;
  const lastError = truncateError(errorMessage);
  if (attempts >= policy.maxAttempts) {
    await tx.outboxEvent.update({
      where: { id: event.id },
      data: { attempts, lastError, deadAt: now },
    });
    return 'dead';
  }
  const nextAttemptAt = new Date(now.getTime() + computeBackoffMs(attempts, policy, random));
  await tx.outboxEvent.update({
    where: { id: event.id },
    data: { attempts, lastError, nextAttemptAt },
  });
  return 'retry';
}

/** Event yang tidak dapat diproses sama sekali (misalnya tipe tidak dikenal) langsung dimatikan. */
export async function markOutboxDead(
  tx: DbClient,
  event: Pick<ClaimedOutboxEvent, 'id' | 'attempts'>,
  errorMessage: string,
  now: Date = new Date(),
): Promise<void> {
  await tx.outboxEvent.update({
    where: { id: event.id },
    data: { attempts: event.attempts + 1, lastError: truncateError(errorMessage), deadAt: now },
  });
}

/** Umur event tertunda tertua dalam detik (metrik `apihub_outbox_oldest_pending_seconds`). */
export async function oldestPendingOutboxAgeSeconds(
  db: DbClient,
  now: Date = new Date(),
): Promise<number> {
  const oldest = await db.outboxEvent.findFirst({
    where: { publishedAt: null, deadAt: null },
    orderBy: { occurredAt: 'asc' },
    select: { occurredAt: true },
  });
  if (!oldest) return 0;
  return Math.max(0, (now.getTime() - oldest.occurredAt.getTime()) / 1000);
}
