import { ApiProblem, buildProblem, PROBLEM_CONTENT_TYPE } from '@apihub/contracts';
import { REQUEST_ID_HEADER, resolveRequestId, setProblemCode } from '@apihub/observability';
import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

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
 * (SDD §7.1). Galat 5xx dilekatkan ke `res.err` agar log akses memuat sebabnya; badan respons
 * tidak pernah memuat stack trace atau pesan internal.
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
    // Galat body ditolak sebelum middleware log akses memberi request ID; ID diturunkan di sini.
    const requestId =
      typeof req.id === 'string' ? req.id : resolveRequestId(req.headers[REQUEST_ID_HEADER]);
    if (!res.getHeader('X-Request-ID')) res.setHeader('X-Request-ID', requestId);
    res
      .status(problem.status)
      .type(PROBLEM_CONTENT_TYPE)
      .json(buildProblem(problem.code, requestId, this.typeBaseUrl, problem.detail));
  }
}

function bodyParserFailure(error: unknown): { status: number; type: string } | null {
  if (typeof error !== 'object' || error === null) return null;
  const { status, type } = error as { status?: unknown; type?: unknown };
  if (typeof status !== 'number' || typeof type !== 'string' || status < 400 || status >= 500)
    return null;
  return { status, type };
}

/**
 * Penerjemah galat `body-parser` (JSON rusak, melebihi 64 KB, charset tak didukung) menjadi
 * `INVALID_BODY`. Didaftarkan tepat setelah parser; galat lain diteruskan apa adanya.
 */
export function bodyParserErrors(
  error: unknown,
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const failure = bodyParserFailure(error);
  if (!failure) {
    next(error);
    return;
  }
  const detail =
    failure.type === 'entity.too.large'
      ? 'Body request melebihi batas 64 KB.'
      : failure.type === 'entity.parse.failed'
        ? 'Body request bukan JSON yang valid.'
        : 'Body request tidak dapat dibaca.';
  next(new ApiProblem('INVALID_BODY', { detail, cause: error }));
}
