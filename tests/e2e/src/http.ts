import { expect } from 'vitest';

export interface HttpResult {
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
  readonly text: string;
}

export async function send(url: string, init: RequestInit = {}): Promise<HttpResult> {
  const response = await fetch(url, {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      // Badan bukan JSON (mis. galat bawaan gateway); uji memeriksa `text` bila perlu.
      body = null;
    }
  }
  return { status: response.status, headers: response.headers, body, text };
}

/** Token client credentials dari endpoint token Keycloak (lewat gateway). */
export async function clientToken(
  tokenUrl: string,
  clientId: string,
  secret: string,
): Promise<string> {
  const result = await send(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: secret,
    }),
  });
  const token = (result.body as { access_token?: unknown } | null)?.access_token;
  if (result.status !== 200 || typeof token !== 'string') {
    throw new Error(`Token ${clientId} gagal diterbitkan: HTTP ${result.status}.`);
  }
  return token;
}

export function bearer(token: string, extra: Record<string, string> = {}): RequestInit {
  return { headers: { Authorization: `Bearer ${token}`, ...extra } };
}

export function jsonPost(token: string, body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

/** Problem Details RFC 9457 dengan `code` dan `request_id` yang sama dengan header X-Request-ID. */
export function expectProblem(result: HttpResult, status: number, code?: string): void {
  expect(result.status, result.text.slice(0, 300)).toBe(status);
  expect(result.headers.get('content-type') ?? '').toMatch(/^application\/problem\+json/);
  const body = result.body as Record<string, unknown>;
  expect(body['status']).toBe(status);
  if (code) expect(body['code']).toBe(code);
  expect(body['request_id']).toBe(result.headers.get('x-request-id'));
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
