import {
  Counter,
  Gauge,
  Histogram,
  createHttpMetrics,
  type HttpMetrics,
} from '@apihub/observability';
import type { PolicyLookupResult } from './policy/policy-resolver.js';
import type { CircuitState, SourceObserver } from './adapters/resilient-source.js';

export interface DataServiceMetrics extends HttpMetrics {
  readonly policyLookups: Counter<'result'>;
  readonly tokenRejections: Counter<'reason'>;
  readonly upstreamCalls: Counter<'adapter' | 'outcome'>;
  readonly upstreamDuration: Histogram<'adapter'>;
  readonly circuitState: Gauge<'adapter'>;
  readonly invalidRecords: Counter<'adapter'>;
  readonly guardDropped: Counter<'resource'>;
  readonly securityEventFailures: Counter;
}

const CIRCUIT_VALUE: Record<CircuitState, number> = { closed: 0, half_open: 1, open: 2 };

/** Metrik khusus Data Service (SDD §11.1). Label tidak pernah memuat client_id atau nilai parameter. */
export function createDataServiceMetrics(): DataServiceMetrics {
  const http = createHttpMetrics('data-service');
  const registers = [http.registry];
  return {
    ...http,
    policyLookups: new Counter({
      name: 'apihub_policy_lookups_total',
      help: 'Resolusi kebijakan menurut hasil: hit L1, refresh, fallback basi, tidak tersedia.',
      labelNames: ['result'] as const,
      registers,
    }),
    tokenRejections: new Counter({
      name: 'apihub_token_rejections_total',
      help: 'Token ditolak menurut alasan internal.',
      labelNames: ['reason'] as const,
      registers,
    }),
    upstreamCalls: new Counter({
      name: 'apihub_upstream_calls_total',
      help: 'Panggilan ke sistem sumber menurut adapter dan hasil.',
      labelNames: ['adapter', 'outcome'] as const,
      registers,
    }),
    upstreamDuration: new Histogram({
      name: 'apihub_upstream_call_duration_seconds',
      help: 'Durasi satu panggilan ke sistem sumber.',
      labelNames: ['adapter'] as const,
      buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 3, 5],
      registers,
    }),
    circuitState: new Gauge({
      name: 'apihub_circuit_state',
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
    guardDropped: new Counter({
      name: 'apihub_guard_dropped_records_total',
      help: 'Record yang dibuang Constraint Guard karena di luar batas grant.',
      labelNames: ['resource'] as const,
      registers,
    }),
    securityEventFailures: new Counter({
      name: 'apihub_security_event_failures_total',
      help: 'Event keamanan yang gagal dikirim ke stream Redis.',
      registers,
    }),
  };
}

export function policyObserver(metrics: DataServiceMetrics): (result: PolicyLookupResult) => void {
  return (result) => metrics.policyLookups.inc({ result });
}

export function sourceObserver(metrics: DataServiceMetrics, adapter: string): SourceObserver {
  return {
    call: (outcome, elapsedMs) => {
      metrics.upstreamCalls.inc({ adapter, outcome });
      metrics.upstreamDuration.observe({ adapter }, elapsedMs / 1000);
    },
    circuit: (state) => metrics.circuitState.set({ adapter }, CIRCUIT_VALUE[state]),
  };
}
