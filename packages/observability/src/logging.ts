import type { IncomingMessage, ServerResponse } from 'node:http';
import { pino, type DestinationStream, type LevelWithSilent, type Logger } from 'pino';
import type { Options } from 'pino-http';
import { REQUEST_ID_HEADER, resolveRequestId } from './request-id.js';

export type { Logger } from 'pino';

/** Field log akses data plane (SDD §11.2). Tidak pernah memuat nilai parameter atau token. */
export interface AccessLogFields {
  client_id?: string;
  application_id?: string;
  route?: string;
  code?: string;
  upstream_ms?: number;
  policy_generation?: number;
  /** Alasan internal penolakan akses (misalnya `grant_suspended`); tidak pernah dikirim ke client. */
  reason?: string;
}

export interface LoggerSettings {
  readonly service: string;
  readonly version: string;
  readonly level: LevelWithSilent;
  /** Jalur yang tidak dicatat sebagai log akses, misalnya health check. */
  readonly ignorePaths?: readonly string[];
}

const ACCESS_LOG_LOCAL = 'apihubAccessLog';
const PROBLEM_CODE_LOCAL = 'apihubProblemCode';

/** Header dan kunci yang selalu disensor bila tidak sengaja ikut dicatat (SDD §8.3). */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  '*.authorization',
  '*.password',
  '*.client_secret',
  '*.access_token',
  '*.refresh_token',
  '*.token',
] as const;

interface LocalsCarrier {
  locals?: Record<string, unknown>;
}

/** `res.locals` milik Express; dibuat bila respons berasal dari server `node:http` biasa. */
function locals(res: unknown): Record<string, unknown> | undefined {
  if (typeof res !== 'object' || res === null) return undefined;
  const carrier = res as LocalsCarrier;
  carrier.locals ??= {};
  return carrier.locals;
}

export function setAccessLogFields(res: unknown, fields: AccessLogFields): void {
  const store = locals(res);
  if (!store) return;
  const current = (store[ACCESS_LOG_LOCAL] as AccessLogFields | undefined) ?? {};
  store[ACCESS_LOG_LOCAL] = { ...current, ...fields };
}

export function getAccessLogFields(res: unknown): AccessLogFields {
  return (locals(res)?.[ACCESS_LOG_LOCAL] as AccessLogFields | undefined) ?? {};
}

/** Kode galat katalog untuk respons ini; dibaca log akses dan metrik HTTP. */
export function setProblemCode(res: unknown, code: string): void {
  const store = locals(res);
  if (store) store[PROBLEM_CODE_LOCAL] = code;
}

export function getProblemCode(res: unknown): string {
  const code = locals(res)?.[PROBLEM_CODE_LOCAL];
  return typeof code === 'string' ? code : '';
}

/** Jalur tanpa query string: nilai parameter kueri tidak pernah masuk log. */
export function pathOf(req: IncomingMessage): string {
  const raw = (req as IncomingMessage & { originalUrl?: string }).originalUrl ?? req.url ?? '';
  const index = raw.indexOf('?');
  return index === -1 ? raw : raw.slice(0, index);
}

/** `destination` hanya diisi pengujian; bawaannya stdout untuk dikumpulkan Grafana Alloy. */
export function createLogger(settings: LoggerSettings, destination?: DestinationStream): Logger {
  const options = {
    level: settings.level,
    base: { service: settings.service, version: settings.version },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: [...REDACT_PATHS], censor: '[REDACTED]' },
    formatters: { level: (label: string) => ({ level: label }) },
  };
  return destination ? pino(options, destination) : pino(options);
}

function withAccessFields(
  res: ServerResponse,
  loggable: Record<string, unknown>,
): Record<string, unknown> {
  const fields = getAccessLogFields(res);
  const code = getProblemCode(res);
  return { ...loggable, ...fields, status: res.statusCode, ...(code ? { code } : {}) };
}

/**
 * Opsi pino-http untuk `nestjs-pino`. Request ID diambil dari `X-Request-ID` yang sah atau
 * dibuat (UUIDv7) lalu dikembalikan di header respons. Serializer hanya mencatat metode dan jalur.
 */
export function createHttpLoggerOptions(
  settings: LoggerSettings,
  destination?: DestinationStream,
): Options {
  const ignored = new Set(settings.ignorePaths ?? []);
  return {
    logger: createLogger(settings, destination),
    wrapSerializers: false,
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const id = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
      res.setHeader('X-Request-ID', id);
      return id;
    },
    customProps: (req: IncomingMessage) => ({
      request_id: (req as IncomingMessage & { id?: unknown }).id,
    }),
    serializers: {
      req: (req: IncomingMessage) => ({ method: req.method, path: pathOf(req) }),
      res: (res: ServerResponse) => ({ status_code: res.statusCode }),
      err: pino.stdSerializers.err,
    },
    customAttributeKeys: { responseTime: 'duration_ms' },
    customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) =>
      err || res.statusCode >= 500 ? 'error' : 'info',
    customSuccessMessage: () => 'request completed',
    customErrorMessage: () => 'request failed',
    customSuccessObject: (
      _req: IncomingMessage,
      res: ServerResponse,
      loggable: Record<string, unknown>,
    ) => withAccessFields(res, loggable),
    customErrorObject: (
      _req: IncomingMessage,
      res: ServerResponse,
      _err: Error,
      loggable: Record<string, unknown>,
    ) => withAccessFields(res, loggable),
    autoLogging: { ignore: (req: IncomingMessage) => ignored.has(pathOf(req)) },
  };
}
