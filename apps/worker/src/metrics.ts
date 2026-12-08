import { Counter, Gauge, createHttpMetrics, type HttpMetrics } from '@apihub/observability';

export interface WorkerMetrics extends HttpMetrics {
  /** Hasil pemrosesan event outbox: `published`, `retry`, `dead`. */
  readonly outboxProcessed: Counter<'event_type' | 'outcome'>;
  /** Event gagal permanen (SDD §11.1, alert `OutboxDead`). */
  readonly outboxDead: Counter<'event_type'>;
  /** Kesehatan jalur terjamin (alert `OutboxStale` >60 detik). */
  readonly outboxOldestPending: Gauge;
  readonly fullSyncs: Counter<'outcome'>;
  readonly heartbeats: Counter<'outcome'>;
}

export function createWorkerMetrics(): WorkerMetrics {
  const http = createHttpMetrics('worker');
  return {
    ...http,
    outboxProcessed: new Counter({
      name: 'apihub_outbox_processed_total',
      help: 'Event outbox yang diproses Worker per tipe dan hasil.',
      labelNames: ['event_type', 'outcome'] as const,
      registers: [http.registry],
    }),
    outboxDead: new Counter({
      name: 'apihub_outbox_dead_total',
      help: 'Event outbox yang gagal permanen.',
      labelNames: ['event_type'] as const,
      registers: [http.registry],
    }),
    outboxOldestPending: new Gauge({
      name: 'apihub_outbox_oldest_pending_seconds',
      help: 'Umur event outbox tertunda tertua, dalam detik.',
      registers: [http.registry],
    }),
    fullSyncs: new Counter({
      name: 'apihub_policy_full_sync_total',
      help: 'Sinkron penuh snapshot kebijakan per hasil.',
      labelNames: ['outcome'] as const,
      registers: [http.registry],
    }),
    heartbeats: new Counter({
      name: 'apihub_policy_heartbeat_total',
      help: 'Hasil heartbeat policy:meta oleh Worker.',
      labelNames: ['outcome'] as const,
      registers: [http.registry],
    }),
  };
}
