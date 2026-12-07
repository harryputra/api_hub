import { ApiProblem, buildProblem, PROBLEM_CONTENT_TYPE } from '@apihub/contracts';
import {
  httpMetricsMiddleware,
  REQUEST_ID_HEADER,
  resolveRequestId,
  setProblemCode,
  type HttpMetrics,
} from '@apihub/observability';
import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

/**
 * Worker hanya membuka `/api/health` di jaringan internal; galat lain tetap berbentuk Problem
 * Details (SDD §7.1) agar seragam dengan layanan lain.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly typeBaseUrl: string) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: unknown }>();
    const res = http.getResponse<Response>();
    const notFound =
      exception instanceof HttpException && [404, 405].includes(exception.getStatus());
    const problem = new ApiProblem(notFound ? 'NOT_FOUND' : 'INTERNAL_ERROR', { cause: exception });
    if (problem.status >= 500) (res as Response & { err?: unknown }).err = problem;
    setProblemCode(res, problem.code);
    if (res.headersSent) return;
    const requestId =
      typeof req.id === 'string' ? req.id : resolveRequestId(req.headers[REQUEST_ID_HEADER]);
    res
      .status(problem.status)
      .type(PROBLEM_CONTENT_TYPE)
      .json(buildProblem(problem.code, requestId, this.typeBaseUrl, problem.detail));
  }
}

function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
}

/** Dipakai `main.ts` dan uji agar perilaku HTTP sama persis. Worker tidak menerima body. */
export function configureHttp(
  app: NestExpressApplication,
  metrics: HttpMetrics,
  problemTypeBaseUrl: string,
): void {
  app.set('x-powered-by', false);
  app.set('etag', false);
  app.use(securityHeaders);
  app.use(httpMetricsMiddleware(metrics));
  app.useGlobalFilters(new ProblemDetailsFilter(problemTypeBaseUrl));
}
