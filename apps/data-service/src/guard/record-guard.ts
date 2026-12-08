import {
  SECURITY_STREAM,
  SECURITY_STREAM_MAXLEN,
  projectRecord,
  recordSatisfies,
  type Constraint,
} from '@apihub/policy';
import type { Redis } from 'ioredis';

/** Event keamanan dikirim satu per satu ke `apihub:security:v1` (SDD §5.1 modul usage). */
export interface SecurityEvent {
  readonly type: 'row_limit_violation';
  readonly client_id: string;
  readonly resource: string;
  readonly dropped: number;
  readonly request_id: string;
  readonly occurred_at: string;
}

export interface SecurityEventSink {
  /** Tanpa menunggu: kegagalan kirim dihitung di metrik, tidak menggagalkan request. */
  emit(event: SecurityEvent): void;
}

export class RedisSecurityEventSink implements SecurityEventSink {
  constructor(
    private readonly redis: Redis,
    private readonly onFailure: () => void,
  ) {}

  emit(event: SecurityEvent): void {
    this.redis
      .xadd(
        SECURITY_STREAM,
        'MAXLEN',
        '~',
        SECURITY_STREAM_MAXLEN,
        '*',
        'type',
        event.type,
        'payload',
        JSON.stringify(event),
      )
      .catch(() => this.onFailure());
  }
}

export interface GuardContext {
  readonly clientId: string;
  readonly resource: string;
  readonly requestId: string;
}

/**
 * Lapis kedua ADR-013: Constraint Guard memeriksa ulang setiap record terhadap batas grant, lalu
 * Field Projector membangun objek baru berisi field yang diizinkan saja. Record di luar batas
 * berarti sumber atau adapter melanggar batas: dibuang, dihitung, dan dilaporkan.
 */
export class RecordGuard {
  constructor(
    private readonly events: SecurityEventSink,
    private readonly onDropped: (resource: string, count: number) => void,
  ) {}

  apply(
    records: readonly Readonly<Record<string, unknown>>[],
    constraints: readonly Constraint[],
    fields: readonly string[],
    context: GuardContext,
  ): Record<string, unknown>[] {
    const allowed: Record<string, unknown>[] = [];
    let dropped = 0;
    for (const record of records) {
      if (recordSatisfies(record, constraints)) allowed.push(projectRecord(record, fields));
      else dropped += 1;
    }
    if (dropped > 0) {
      this.onDropped(context.resource, dropped);
      this.events.emit({
        type: 'row_limit_violation',
        client_id: context.clientId,
        resource: context.resource,
        dropped,
        request_id: context.requestId,
        occurred_at: new Date().toISOString(),
      });
    }
    return allowed;
  }
}
