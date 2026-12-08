import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { getProblemCode } from './logging.js';

export interface HttpMetrics {
  readonly registry: Registry;
  readonly requests: Counter<'route' | 'method' | 'status' | 'code'>;
  readonly duration: Histogram<'route'>;
}

/**
 * Registry Prometheus per layanan dengan label `service` dan metrik HTTP baku (SDD §11.1).
 * Label tidak pernah memuat data pribadi atau nilai parameter.
 */
export function createHttpMetrics(service: string): HttpMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service });
  collectDefaultMetrics({ register: registry });
  const requests = new Counter({
    name: 'apihub_http_requests_total',
    help: 'Jumlah request HTTP per rute, metode, status, dan kode galat katalog.',
    labelNames: ['route', 'method', 'status', 'code'] as const,
    registers: [registry],
  });
  const duration = new Histogram({
    name: 'apihub_http_request_duration_seconds',
    help: 'Durasi request HTTP.',
    labelNames: ['route'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [registry],
  });
  return { registry, requests, duration };
}

interface ExpressLikeRequest extends IncomingMessage {
  baseUrl?: string;
  route?: { path?: unknown };
}

/** Rute berupa pola Express (`/api/v1/publications`), bukan URL mentah, agar kardinalitas terjaga. */
export function routeLabel(req: ExpressLikeRequest): string {
  const pattern = req.route?.path;
  return typeof pattern === 'string' ? `${req.baseUrl ?? ''}${pattern}` : 'unmatched';
}

/** Middleware Express yang mencatat jumlah dan durasi request saat respons selesai. */
export function httpMetricsMiddleware(metrics: HttpMetrics) {
  return (req: ExpressLikeRequest, res: ServerResponse, next: () => void): void => {
    const stop = metrics.duration.startTimer();
    res.on('finish', () => {
      const route = routeLabel(req);
      metrics.requests.inc({
        route,
        method: req.method ?? 'UNKNOWN',
        status: String(res.statusCode),
        code: getProblemCode(res),
      });
      stop({ route });
    });
    next();
  };
}

/**
 * Server metrik di port internal terpisah: `/metrics` tidak pernah dirutekan gateway (SDD §7.2).
 */
export function startMetricsServer(
  registry: Registry,
  port: number,
  host: string,
): Promise<Server> {
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && req.url === '/metrics') {
      registry
        .metrics()
        .then((body) => {
          res.writeHead(200, { 'Content-Type': registry.contentType });
          res.end(body);
        })
        .catch(() => {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('metrics unavailable');
        });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

// Layanan membuat metrik tambahan pada registry yang sama tanpa bergantung langsung pada prom-client.
export { Counter, Gauge, Histogram } from 'prom-client';
