import type { Request } from 'express';

/** Anggaran total satu request data (SDD §5.6), di bawah timeout rute gateway 8 detik. */
export const REQUEST_BUDGET_MS = 5_000;
const TRACEPARENT_PATTERN = /^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;

export interface DataEnvelope {
  readonly data: readonly Record<string, unknown>[];
  readonly meta: {
    readonly page_size: number;
    readonly next_cursor: string | null;
    readonly data_as_of: string;
  };
  readonly request_id: string;
}

/**
 * Kueri mentah dari URL asli. Objek tanpa prototipe: kunci seperti `__proto__` menjadi parameter
 * biasa yang lalu ditolak sebagai tak dikenal. Parameter berulang dikumpulkan agar ditolak validasi.
 */
export function rawQuery(req: Request): Record<string, string | string[]> {
  const raw = Object.create(null) as Record<string, string | string[]>;
  for (const [key, value] of new URL(req.originalUrl, 'http://data-service.invalid').searchParams) {
    const existing = raw[key];
    raw[key] =
      existing === undefined
        ? value
        : [...(Array.isArray(existing) ? existing : [existing]), value];
  }
  return raw;
}

/** `traceparent` W3C yang sah diteruskan ke sumber; selain itu dibuang. */
export function traceparentOf(req: Request): { traceparent?: string } {
  const traceparent = req.headers['traceparent'];
  return typeof traceparent === 'string' && TRACEPARENT_PATTERN.test(traceparent)
    ? { traceparent }
    : {};
}

export function requestIdOf(req: Request & { id?: unknown }): string {
  return typeof req.id === 'string' ? req.id : '';
}

export function nowIsoSeconds(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}
