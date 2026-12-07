import { v7 as uuidv7 } from 'uuid';

/** `X-Request-ID` dari luar diterima bila 8–128 karakter `[A-Za-z0-9._-]` (SDD §5.1). */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;
export const REQUEST_ID_HEADER = 'x-request-id';

export function newRequestId(): string {
  return uuidv7();
}

/** Memakai ID dari header bila formatnya sah; selain itu membuat UUIDv7 baru. */
export function resolveRequestId(header: unknown): string {
  const candidate = Array.isArray(header) ? header[0] : header;
  return typeof candidate === 'string' && REQUEST_ID_PATTERN.test(candidate)
    ? candidate
    : newRequestId();
}
