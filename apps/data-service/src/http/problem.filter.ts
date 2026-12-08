import { ApiProblem, buildProblem, PROBLEM_CONTENT_TYPE } from '@apihub/contracts';
import { newRequestId, setProblemCode } from '@apihub/observability';
import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';

function toApiProblem(exception: unknown): ApiProblem {
  if (exception instanceof ApiProblem) return exception;
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    if (status === 404 || status === 405) return new ApiProblem('NOT_FOUND', { cause: exception });
    if (status >= 400 && status < 500)
      return new ApiProblem('INVALID_PARAMETER', { cause: exception });
  }
  return new ApiProblem('INTERNAL_ERROR', { cause: exception });
}

/**
 * Semua galat keluar sebagai RFC 9457 `application/problem+json` dengan `code` dan `request_id`
 * (SDD §7.1). Galat 5xx dilekatkan ke `res.err` agar log akses pino-http memuat sebabnya; badan
 * respons tidak pernah memuat stack trace atau pesan internal.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly typeBaseUrl: string) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: unknown }>();
    const res = http.getResponse<Response>();
    const problem = toApiProblem(exception);
    if (problem.status >= 500) (res as Response & { err?: unknown }).err = problem;
    setProblemCode(res, problem.code);
    if (res.headersSent) return;
    for (const [name, value] of Object.entries(problem.headers)) res.setHeader(name, value);
    const requestId = typeof req.id === 'string' ? req.id : newRequestId();
    res
      .status(problem.status)
      .type(PROBLEM_CONTENT_TYPE)
      .json(buildProblem(problem.code, requestId, this.typeBaseUrl, problem.detail));
  }
}
