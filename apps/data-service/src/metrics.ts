import {
  Counter,
  Gauge,
  Histogram,
  createHttpMetrics,
  type HttpMetrics,
} from '@apihub/observability';
import type { EngineObserver } from '@apihub/source-engine';
import type { PolicyLookupResult } from './policy/policy-resolver.js';
import type { CircuitState, SourceObserver } from './adapters/resilient-source.js';

export interface DataServiceMetrics extends HttpMetrics {
  readonly policyResolutions: Counter<'source' | 'outcome'>;
  readonly tokenRejections: Counter<'reason'>;
  readonly upstreamDuration: Histogram<'adapter' | 'outcome'>;
  readonly circuitState: Gauge<'adapter'>;
  readonly invalidRecords: Counter<'adapter'>;
  readonly constraintViolations: Counter<'resource'>;
  readonly securityEventFailures: Counter;
  /** Hasil setiap pengambilan JWKS (`success`, `failure`), untuk alert JwksRefreshFailed. */
  readonly jwksRefresh: Counter<'outcome'>;
  /**
   * Hasil pembacaan `policy:meta` terakhir: `refreshed_at` (epoch ms) dan penulisnya, atau `null`
   * bila kunci tidak ada. Pembacaan yang gagal tidak dilaporkan, sehingga umur terus bertambah.
   */
  recordPolicyMeta(meta: { readonly refreshedAt: number; readonly writer: string } | null): void;
}

const CIRCUIT_VALUE: Record<CircuitState, number> = { closed: 0, half_open: 1, open: 2 };

/** Label `source`/`outcome` SDD §11.1 untuk setiap hasil resolusi kebijakan. */
const RESOLUTION_LABELS: Record<
  PolicyLookupResult,
  { readonly source: 'l1' | 'redis'; readonly outcome: string }
> = {
  hit: { source: 'l1', outcome: 'hit' },
  refresh: { source: 'redis', outcome: 'ok' },
  stale_fallback: { source: 'l1', outcome: 'stale' },
  unavailable: { source: 'redis', outcome: 'unavailable' },
};

const KNOWN_META_WRITERS = new Set(['management-api', 'worker']);

/** Metrik khusus Data Service (SDD §11.1). Label tidak pernah memuat client_id atau nilai parameter. */
export function createDataServiceMetrics(now: () => number = Date.now): DataServiceMetrics {
  const http = createHttpMetrics('data-service');
  const registers = [http.registry];
  let policyMeta: { readonly refreshedAt: number; readonly writer: string } | null = null;
  const jwksRefresh = new Counter({
    name: 'apihub_jwks_refresh_total',
    help: 'Pengambilan JWKS realm apihub-clients menurut hasil (success, failure).',
    labelNames: ['outcome'] as const,
    registers,
  });
  // Kedua seri ada sejak start agar increase() di alert juga menghitung kegagalan pertama.
  for (const outcome of ['success', 'failure']) jwksRefresh.inc({ outcome }, 0);
  // Gauge berlabel agar seri hilang saat kunci meta tidak ada: alert PolicyMetaMissing memakai
  // absent(). Gauge tanpa label selalu mengekspor nilai, sehingga tidak bisa dipakai di sini.
  new Gauge({
    name: 'apihub_policy_meta_age_seconds',
    help: 'Umur heartbeat policy:meta menurut pembacaan terakhir; tidak ada bila kunci meta hilang.',
    labelNames: ['writer'] as const,
    registers,
    collect() {
      this.reset();
      if (policyMeta === null) return;
      this.set({ writer: policyMeta.writer }, Math.max(0, (now() - policyMeta.refreshedAt) / 1000));
    },
  });
  return {
    ...http,
    recordPolicyMeta: (meta) => {
      policyMeta =
        meta === null
          ? null
          : {
              refreshedAt: meta.refreshedAt,
              writer: KNOWN_META_WRITERS.has(meta.writer) ? meta.writer : 'other',
            };
    },
    policyResolutions: new Counter({
      name: 'apihub_policy_resolution_total',
      help: 'Resolusi kebijakan menurut sumber (l1, redis) dan hasil.',
      labelNames: ['source', 'outcome'] as const,
      registers,
    }),
    tokenRejections: new Counter({
      name: 'apihub_token_rejections_total',
      help: 'Token ditolak menurut alasan internal.',
      labelNames: ['reason'] as const,
      registers,
    }),
    upstreamDuration: new Histogram({
      name: 'apihub_upstream_request_duration_seconds',
      help: 'Durasi satu panggilan ke sistem sumber menurut adapter dan hasil.',
      labelNames: ['adapter', 'outcome'] as const,
      buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5],
      registers,
    }),
    circuitState: new Gauge({
      name: 'apihub_upstream_circuit_state',
      help: 'Status circuit breaker adapter: 0 tertutup, 1 setengah terbuka, 2 terbuka.',
      labelNames: ['adapter'] as const,
      registers,
    }),
    invalidRecords: new Counter({
      name: 'apihub_source_invalid_records_total',
      help: 'Record sumber yang gagal validasi skema kanonik dan dibuang.',
      labelNames: ['adapter'] as const,
      registers,
    }),
    constraintViolations: new Counter({
      name: 'apihub_constraint_violation_total',
      help: 'Record yang dibuang Constraint Guard karena di luar batas grant; harus selalu nol.',
      labelNames: ['resource'] as const,
      registers,
    }),
    securityEventFailures: new Counter({
      name: 'apihub_security_event_failures_total',
      help: 'Event keamanan yang gagal dikirim ke stream Redis.',
      registers,
    }),
    jwksRefresh,
  };
}

export function policyObserver(metrics: DataServiceMetrics): (result: PolicyLookupResult) => void {
  return (result) => metrics.policyResolutions.inc(RESOLUTION_LABELS[result]);
}

export function sourceObserver(metrics: DataServiceMetrics, adapter: string): SourceObserver {
  return {
    call: (outcome, elapsedMs) => {
      metrics.upstreamDuration.observe({ adapter, outcome }, elapsedMs / 1000);
    },
    circuit: (state) => metrics.circuitState.set({ adapter }, CIRCUIT_VALUE[state]),
  };
}

/**
 * Pengamat mesin sumber pilot ADR-015. Label `adapter` = `pilot:<deskriptor>`; mesin SQL melaporkan
 * hasil `success|timeout|unavailable|schema|error|bulkhead_full`, mesin HTTP hanya penolakan batas laju
 * (panggilan HTTP-nya diamati `sourceObserver` koneksi).
 */
export function engineObserver(metrics: DataServiceMetrics, adapter: string): EngineObserver {
  return {
    call: (outcome, elapsedMs) => {
      metrics.upstreamDuration.observe({ adapter, outcome }, elapsedMs / 1000);
    },
    invalidRecords: (count) => metrics.invalidRecords.inc({ adapter }, count),
  };
}
