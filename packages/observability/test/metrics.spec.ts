import type { AddressInfo } from 'node:net';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  createHttpMetrics,
  httpMetricsMiddleware,
  routeLabel,
  setProblemCode,
  startMetricsServer,
} from '../src/index.js';

describe('metrik HTTP', () => {
  it('memakai pola rute, bukan URL mentah', () => {
    expect(routeLabel({ baseUrl: '', route: { path: '/api/v1/publications' } } as never)).toBe(
      '/api/v1/publications',
    );
    expect(routeLabel({} as never)).toBe('unmatched');
  });

  it('mencatat status dan kode galat saat respons selesai', async () => {
    const metrics = createHttpMetrics('uji');
    const res = Object.assign(new EventEmitter(), {
      statusCode: 403,
      locals: {},
    }) as unknown as ServerResponse;
    const req = {
      method: 'GET',
      baseUrl: '',
      route: { path: '/api/v1/publications' },
    } as unknown as IncomingMessage;
    let called = false;
    httpMetricsMiddleware(metrics)(req, res, () => {
      called = true;
    });
    setProblemCode(res, 'NO_ACTIVE_GRANT');
    (res as unknown as EventEmitter).emit('finish');
    expect(called).toBe(true);
    const output = await metrics.registry.metrics();
    expect(output).toContain(
      'apihub_http_requests_total{route="/api/v1/publications",method="GET",status="403",code="NO_ACTIVE_GRANT",service="uji"} 1',
    );
  });

  it('server metrik hanya melayani GET /metrics', async () => {
    const metrics = createHttpMetrics('uji');
    const server = await startMetricsServer(metrics.registry, 0, '127.0.0.1');
    const { port } = server.address() as AddressInfo;
    try {
      const ok = await fetch(`http://127.0.0.1:${port}/metrics`);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toContain('apihub_http_request_duration_seconds');
      const missing = await fetch(`http://127.0.0.1:${port}/lain`);
      expect(missing.status).toBe(404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
