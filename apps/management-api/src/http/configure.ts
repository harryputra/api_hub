import { httpMetricsMiddleware, type HttpMetrics } from '@apihub/observability';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { bodyParserErrors, ProblemDetailsFilter } from './problem.filter.js';

/** Batas body Management API (SDD §8.4). */
export const BODY_LIMIT = '64kb';

/**
 * Header keamanan global (SDD §8.4). Management API hanya dipanggil BFF dan CLI dari sisi server,
 * jadi tanpa CORS; respons tidak pernah di-cache dan tidak boleh dibingkai.
 */
function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  next();
}

/**
 * Dipakai `main.ts` dan uji agar perilaku HTTP sama persis. Aplikasi wajib dibuat dengan
 * `bodyParser: false` supaya parser JSON di sini satu-satunya, dengan batas 64 KB.
 */
export function configureHttp(
  app: NestExpressApplication,
  metrics: HttpMetrics,
  problemTypeBaseUrl: string,
): void {
  app.set('x-powered-by', false);
  app.set('etag', false);
  app.use(securityHeaders);
  app.use(httpMetricsMiddleware(metrics));
  app.useBodyParser('json', { limit: BODY_LIMIT });
  app.use(bodyParserErrors);
  app.useGlobalFilters(new ProblemDetailsFilter(problemTypeBaseUrl));
}
