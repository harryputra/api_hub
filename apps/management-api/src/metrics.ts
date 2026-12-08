import { Counter, createHttpMetrics, type HttpMetrics } from '@apihub/observability';

export interface ManagementMetrics extends HttpMetrics {
  /** Jalur cepat gagal; jalur terjamin (outbox) tetap menyusul (ADR-003). */
  readonly fastPathFailures: Counter;
  readonly heartbeats: Counter<'outcome'>;
  readonly jwksRefresh: Counter<'outcome'>;
}

export function createManagementMetrics(): ManagementMetrics {
  const http = createHttpMetrics('management-api');
  return {
    ...http,
    fastPathFailures: new Counter({
      name: 'apihub_policy_fast_path_failures_total',
      help: 'Penerbitan snapshot jalur cepat yang gagal setelah transaksi commit.',
      registers: [http.registry],
    }),
    heartbeats: new Counter({
      name: 'apihub_policy_heartbeat_total',
      help: 'Hasil heartbeat policy:meta oleh Management API.',
      labelNames: ['outcome'] as const,
      registers: [http.registry],
    }),
    jwksRefresh: new Counter({
      name: 'apihub_jwks_refresh_total',
      help: 'Kegagalan pengambilan JWKS realm apihub-portal.',
      labelNames: ['outcome'] as const,
      registers: [http.registry],
    }),
  };
}
