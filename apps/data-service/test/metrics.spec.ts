import { describe, expect, it } from 'vitest';
import { policyMetaReading } from '../src/lifecycle.js';
import { createDataServiceMetrics, policyObserver, sourceObserver } from '../src/metrics.js';

const META_AGE_SERIES = /^apihub_policy_meta_age_seconds\{/m;

describe('metrik Data Service (SDD §11.1)', () => {
  it('umur policy:meta hanya diekspor selama kunci meta ada', async () => {
    let now = Date.parse('2026-12-08T10:00:30Z');
    const metrics = createDataServiceMetrics(() => now);
    expect(await metrics.registry.metrics()).not.toMatch(META_AGE_SERIES);

    metrics.recordPolicyMeta({ refreshedAt: Date.parse('2026-12-08T10:00:00Z'), writer: 'worker' });
    expect(await metrics.registry.metrics()).toContain(
      'apihub_policy_meta_age_seconds{writer="worker",service="data-service"} 30',
    );

    now += 60_000;
    expect(await metrics.registry.metrics()).toContain(
      'apihub_policy_meta_age_seconds{writer="worker",service="data-service"} 90',
    );

    metrics.recordPolicyMeta(null);
    expect(await metrics.registry.metrics()).not.toMatch(META_AGE_SERIES);
  });

  it('penulis meta di luar daftar diberi label other agar kardinalitas tetap kecil', async () => {
    const metrics = createDataServiceMetrics(() => Date.parse('2026-12-08T10:00:00Z'));
    metrics.recordPolicyMeta({ refreshedAt: Date.parse('2026-12-08T10:00:00Z'), writer: 'smoke' });
    expect(await metrics.registry.metrics()).toContain(
      'apihub_policy_meta_age_seconds{writer="other",service="data-service"} 0',
    );
  });

  it('label resolusi kebijakan, upstream, circuit, dan Constraint Guard mengikuti SDD', async () => {
    const metrics = createDataServiceMetrics();
    const observe = policyObserver(metrics);
    observe('hit');
    observe('refresh');
    observe('stale_fallback');
    observe('unavailable');
    const source = sourceObserver(metrics, 'publication');
    source.call('success', 120);
    source.call('timeout', 3000);
    source.circuit('open');
    metrics.constraintViolations.inc({ resource: 'publications' }, 2);

    const output = await metrics.registry.metrics();
    expect(output).toContain(
      'apihub_policy_resolution_total{source="l1",outcome="hit",service="data-service"} 1',
    );
    expect(output).toContain(
      'apihub_policy_resolution_total{source="redis",outcome="ok",service="data-service"} 1',
    );
    expect(output).toContain(
      'apihub_policy_resolution_total{source="l1",outcome="stale",service="data-service"} 1',
    );
    expect(output).toContain(
      'apihub_policy_resolution_total{source="redis",outcome="unavailable",service="data-service"} 1',
    );
    // Histogram prom-client menaruh label default sebelum label metrik.
    expect(output).toContain(
      'apihub_upstream_request_duration_seconds_count{service="data-service",adapter="publication",outcome="success"} 1',
    );
    expect(output).toContain(
      'apihub_upstream_request_duration_seconds_count{service="data-service",adapter="publication",outcome="timeout"} 1',
    );
    expect(output).toContain(
      'apihub_upstream_circuit_state{adapter="publication",service="data-service"} 2',
    );
    expect(output).toContain(
      'apihub_constraint_violation_total{resource="publications",service="data-service"} 2',
    );
  });

  it('apihub_jwks_refresh_total mengekspor success dan failure bernilai 0 sejak start', async () => {
    const metrics = createDataServiceMetrics();
    const initial = await metrics.registry.metrics();
    expect(initial).toContain(
      'apihub_jwks_refresh_total{outcome="success",service="data-service"} 0',
    );
    expect(initial).toContain(
      'apihub_jwks_refresh_total{outcome="failure",service="data-service"} 0',
    );
    metrics.jwksRefresh.inc({ outcome: 'failure' });
    expect(await metrics.registry.metrics()).toContain(
      'apihub_jwks_refresh_total{outcome="failure",service="data-service"} 1',
    );
  });
});

describe('policyMetaReading', () => {
  it('meta tanpa refreshed_at yang terbaca diperlakukan sebagai kunci hilang', () => {
    expect(policyMetaReading(null)).toBeNull();
    expect(policyMetaReading({ writer: 'worker' })).toBeNull();
    expect(policyMetaReading({ refreshed_at: 'bukan-tanggal', writer: 'worker' })).toBeNull();
  });

  it('meta sah menghasilkan waktu heartbeat dan penulisnya', () => {
    expect(
      policyMetaReading({ refreshed_at: '2026-12-08T10:00:00Z', writer: 'management-api' }),
    ).toEqual({ refreshedAt: Date.parse('2026-12-08T10:00:00Z'), writer: 'management-api' });
    expect(policyMetaReading({ refreshed_at: '2026-12-08T10:00:00Z' })).toEqual({
      refreshedAt: Date.parse('2026-12-08T10:00:00Z'),
      writer: '',
    });
  });
});
