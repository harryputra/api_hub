import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { pinoHttp } from 'pino-http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createHttpLoggerOptions,
  createLogger,
  setAccessLogFields,
  setProblemCode,
} from '../src/index.js';

const SYNTHETIC_TOKEN = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJyYWhhc2lhIn0.c2lnbmF0dXJlLXJhaGFzaWE';

function captureStream(lines: string[]): Writable {
  return new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(
        ...chunk
          .toString('utf8')
          .split('\n')
          .filter((line) => line.length > 0),
      );
      callback();
    },
  });
}

let server: Server | undefined;

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = undefined;
});

async function call(
  lines: string[],
  path: string,
  headers: Record<string, string>,
): Promise<{ status: number; requestId: string | undefined }> {
  const middleware = pinoHttp(
    createHttpLoggerOptions(
      { service: 'uji', version: '0.0.0', level: 'info', ignorePaths: ['/api/health'] },
      captureStream(lines),
    ),
  );
  server = createServer((req, res) => {
    middleware(req, res);
    setAccessLogFields(res, { client_id: 'app-production', route: '/api/v1/publications' });
    setProblemCode(res, 'INSUFFICIENT_SCOPE');
    res.statusCode = 403;
    res.end('{}');
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, headers }, (res) => {
      res.resume();
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, requestId: res.headers['x-request-id'] as string }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

async function waitFor(lines: string[]): Promise<void> {
  for (let attempt = 0; attempt < 50 && lines.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('log akses', () => {
  it('tidak pernah memuat token, cookie, maupun nilai parameter kueri (NT-04)', async () => {
    const lines: string[] = [];
    const result = await call(
      lines,
      `/api/v1/publications?cursor=${SYNTHETIC_TOKEN}&fields=title`,
      {
        Authorization: `Bearer ${SYNTHETIC_TOKEN}`,
        Cookie: `session=${SYNTHETIC_TOKEN}`,
        'X-Request-ID': 'req-from-gateway-0001',
      },
    );
    await waitFor(lines);
    expect(result.status).toBe(403);
    expect(result.requestId).toBe('req-from-gateway-0001');
    const output = lines.join('\n');
    expect(output).not.toContain(SYNTHETIC_TOKEN);
    expect(output).not.toContain('fields=title');
    const entry = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(entry).toMatchObject({
      level: 'info',
      service: 'uji',
      request_id: 'req-from-gateway-0001',
      client_id: 'app-production',
      route: '/api/v1/publications',
      code: 'INSUFFICIENT_SCOPE',
      status: 403,
      req: { method: 'GET', path: '/api/v1/publications' },
    });
    expect(typeof entry['duration_ms']).toBe('number');
  });

  it('membuat request ID baru bila header tidak sah', async () => {
    const lines: string[] = [];
    const result = await call(lines, '/api/v1/publications', { 'X-Request-ID': 'pendek' });
    expect(result.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('tidak mencatat health check', async () => {
    const lines: string[] = [];
    await call(lines, '/api/health', {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(lines).toHaveLength(0);
  });
});

describe('createLogger', () => {
  it('menyensor kunci rahasia yang tidak sengaja dicatat', () => {
    const lines: string[] = [];
    const logger = createLogger(
      { service: 'uji', version: '0', level: 'info' },
      captureStream(lines),
    );
    logger.info({ payload: { client_secret: 'rahasia-sekali', password: 'p4ss' } }, 'uji redaksi');
    logger.flush();
    const output = lines.join('\n');
    expect(output).not.toContain('rahasia-sekali');
    expect(output).not.toContain('p4ss');
    expect(output).toContain('[REDACTED]');
  });
});
