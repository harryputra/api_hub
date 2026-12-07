import { httpMetricsMiddleware, type HttpMetrics } from '@apihub/observability';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { ProblemDetailsFilter } from './problem.filter.js';

/** Header data plane (SDD §8.4): tanpa cache, tanpa sniffing, HSTS; tanpa CORS (server ke server). */
function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
}

/** Dipakai `main.ts` dan uji agar perilaku HTTP sama persis. */
export function configureHttp(app: NestExpressApplication, metrics: HttpMetrics, problemTypeBaseUrl: string): void {
  app.set('x-powered-by', false);
  app.set('etag', false);
  app.use(securityHeaders);
  app.use(httpMetricsMiddleware(metrics));
  app.useGlobalFilters(new ProblemDetailsFilter(problemTypeBaseUrl));
}
