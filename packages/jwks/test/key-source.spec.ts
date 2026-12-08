import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { errors, exportJWK, generateKeyPair, jwtVerify, SignJWT, type JWK } from 'jose';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createJwksKeySource,
  JWKS_COOLDOWN_MS,
  JWKS_MAX_AGE_MS,
  JwksUnavailableError,
  type JwksKeySource,
  type JwksRefreshOutcome,
} from '../src/index.js';

/** Perilaku server JWKS tiruan: menjawab kunci, status/body tertentu, menggantung, atau memutus koneksi. */
type Mode =
  | { readonly kind: 'keys'; readonly keys: readonly JWK[] }
  | { readonly kind: 'status'; readonly status: number }
  | { readonly kind: 'body'; readonly body: string }
  | { readonly kind: 'hang' }
  | { readonly kind: 'reset' };

class FakeJwksServer {
  mode: Mode = { kind: 'keys', keys: [] };
  requests = 0;
  url = '';
  private readonly server: Server = createServer((request, response) => this.handle(response));
  private readonly hanging = new Set<ServerResponse>();

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/certs`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** Memutus request yang digantung agar pengambilan selesai (gagal) sebelum uji berakhir. */
  releaseHanging(): void {
    for (const response of this.hanging) response.socket?.destroy();
    this.hanging.clear();
  }

  private handle(response: ServerResponse): void {
    this.requests += 1;
    const mode = this.mode;
    if (mode.kind === 'hang') {
      this.hanging.add(response);
    } else if (mode.kind === 'reset') {
      response.socket?.destroy();
    } else if (mode.kind === 'status') {
      response.writeHead(mode.status, { location: 'http://127.0.0.1:9/certs' }).end();
    } else {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(mode.kind === 'body' ? mode.body : JSON.stringify({ keys: mode.keys }));
    }
  }
}

interface TestKey {
  readonly jwk: JWK;
  readonly token: string;
}

async function createKey(kid: string): Promise<TestKey> {
  const { publicKey, privateKey } = await generateKeyPair('ES256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' };
  const token = await new SignJWT({ sub: `uji-${kid}` })
    .setProtectedHeader({ alg: 'ES256', kid })
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);
  return { jwk, token };
}

async function subjectOf(source: JwksKeySource, token: string): Promise<string | undefined> {
  return (await jwtVerify(token, source.getKey)).payload.sub;
}

/** Memberi waktu pengambilan di latar yang (seharusnya tidak) dimulai untuk sampai ke server. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

describe('createJwksKeySource', () => {
  let keyA: TestKey;
  let keyB: TestKey;
  let server: FakeJwksServer;
  let clock: number;
  let outcomes: JwksRefreshOutcome[];
  const now = () => clock;
  const onRefresh = (outcome: JwksRefreshOutcome) => outcomes.push(outcome);

  beforeAll(async () => {
    [keyA, keyB] = await Promise.all([createKey('kunci-a'), createKey('kunci-b')]);
  });

  beforeEach(async () => {
    server = new FakeJwksServer();
    server.mode = { kind: 'keys', keys: [keyA.jwk] };
    await server.start();
    clock = 1_000_000;
    outcomes = [];
  });

  afterEach(async () => {
    await server.stop();
  });

  it('memuat JWKS saat pertama dipakai, lalu memakai cache tanpa mengambil ulang', async () => {
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, onRefresh });
    expect(source.isLoaded()).toBe(false);
    for (let index = 0; index < 3; index += 1) {
      expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    }
    expect(source.isLoaded()).toBe(true);
    expect(server.requests).toBe(1);
    expect(outcomes).toEqual(['success']);
  });

  it('verifikasi bersamaan tanpa set kunci digabung menjadi satu pengambilan', async () => {
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, now, onRefresh });
    const subjects = await Promise.all(
      Array.from({ length: 5 }, () => subjectOf(source, keyA.token)),
    );
    expect(subjects).toEqual(Array.from({ length: 5 }, () => 'uji-kunci-a'));
    expect(server.requests).toBe(1);
  });

  it('tanpa set kunci: gagal tertutup, percobaan dari request menunggu jeda, refresh() tidak', async () => {
    const errorsSeen: unknown[] = [];
    const source = createJwksKeySource(server.url, {
      timeoutMs: 2_000,
      now,
      onRefresh: (outcome, error) => {
        outcomes.push(outcome);
        if (error) errorsSeen.push(error);
      },
    });
    server.mode = { kind: 'reset' };
    await expect(subjectOf(source, keyA.token)).rejects.toBeInstanceOf(JwksUnavailableError);
    expect(outcomes).toEqual(['failure']);
    expect(errorsSeen[0]).toBeInstanceOf(JwksUnavailableError);

    server.mode = { kind: 'keys', keys: [keyA.jwk] };
    clock += JWKS_COOLDOWN_MS - 1;
    const rejected = await subjectOf(source, keyA.token).catch((error: unknown) => error);
    expect(rejected).toBeInstanceOf(JwksUnavailableError);
    expect((rejected as Error).message).toMatch(/^JWKS tidak dapat diambil: fetch failed/);
    expect(server.requests).toBe(1);

    await source.refresh();
    expect(source.isLoaded()).toBe(true);
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    expect(server.requests).toBe(2);
    expect(outcomes).toEqual(['failure', 'success']);
  });

  it('tanpa set kunci: request setelah jeda mencoba lagi dan pulih', async () => {
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, now, onRefresh });
    server.mode = { kind: 'status', status: 503 };
    await expect(subjectOf(source, keyA.token)).rejects.toThrow('JWKS menjawab HTTP 503');
    server.mode = { kind: 'keys', keys: [keyA.jwk] };
    clock += JWKS_COOLDOWN_MS;
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    expect(outcomes).toEqual(['failure', 'success']);
  });

  it('T-1: JWKS mati setelah cache kedaluwarsa, token sah tetap diterima (stale-if-error)', async () => {
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, now, onRefresh });
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    server.mode = { kind: 'reset' };

    clock += JWKS_MAX_AGE_MS;
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    await vi.waitFor(() => expect(outcomes).toEqual(['success', 'failure']));
    expect(source.isLoaded()).toBe(true);

    // Dalam jeda 30 detik setelah percobaan gagal: tidak ada pengambilan baru.
    clock += JWKS_COOLDOWN_MS - 1;
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    await settle();
    expect(server.requests).toBe(2);

    clock += 1;
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    await vi.waitFor(() => expect(outcomes).toEqual(['success', 'failure', 'failure']));
    expect(server.requests).toBe(3);

    // Keycloak pulih: pengambilan berikutnya berhasil dan umur set dihitung ulang.
    server.mode = { kind: 'keys', keys: [keyA.jwk] };
    clock += JWKS_COOLDOWN_MS;
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    await vi.waitFor(() => expect(outcomes.at(-1)).toBe('success'));
    clock += JWKS_MAX_AGE_MS - 1;
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    await settle();
    expect(server.requests).toBe(4);
  });

  it('set basi diperbarui di latar tanpa menahan verifikasi', async () => {
    const source = createJwksKeySource(server.url, { timeoutMs: 5_000, now, onRefresh });
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    server.mode = { kind: 'hang' };
    clock += JWKS_MAX_AGE_MS;

    const started = performance.now();
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    expect(performance.now() - started).toBeLessThan(1_000);
    await vi.waitFor(() => expect(server.requests).toBe(2));
    expect(outcomes).toEqual(['success']);

    server.releaseHanging();
    await vi.waitFor(() => expect(outcomes).toEqual(['success', 'failure']));
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
  });

  it('pembaruan di latar yang berhasil mengganti set kunci (kunci pensiun ditolak)', async () => {
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, now, onRefresh });
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    server.mode = { kind: 'keys', keys: [keyB.jwk] };
    clock += JWKS_MAX_AGE_MS;
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    await vi.waitFor(() => expect(outcomes).toEqual(['success', 'success']));
    await expect(subjectOf(source, keyA.token)).rejects.toBeInstanceOf(errors.JWKSNoMatchingKey);
    expect(await subjectOf(source, keyB.token)).toBe('uji-kunci-b');
    expect(server.requests).toBe(2);
  });

  it('kid baru (rotasi) memicu pengambilan ulang paling cepat sekali per jeda', async () => {
    const source = createJwksKeySource(server.url, {
      timeoutMs: 2_000,
      maxAgeMs: 60_000,
      cooldownMs: 1_000,
      now,
      onRefresh,
    });
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    server.mode = { kind: 'keys', keys: [keyA.jwk, keyB.jwk] };

    await expect(subjectOf(source, keyB.token)).rejects.toBeInstanceOf(errors.JWKSNoMatchingKey);
    expect(server.requests).toBe(1);

    clock += 1_000;
    expect(await subjectOf(source, keyB.token)).toBe('uji-kunci-b');
    expect(await subjectOf(source, keyB.token)).toBe('uji-kunci-b');
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    expect(server.requests).toBe(2);
    expect(outcomes).toEqual(['success', 'success']);
  });

  it('kid tak dikenal saat JWKS gagal diambil: tetap kid tak dikenal, set lama tetap dipakai', async () => {
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, now, onRefresh });
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    server.mode = { kind: 'reset' };
    clock += JWKS_COOLDOWN_MS;

    await expect(subjectOf(source, keyB.token)).rejects.toBeInstanceOf(errors.JWKSNoMatchingKey);
    expect(outcomes).toEqual(['success', 'failure']);
    await expect(subjectOf(source, keyB.token)).rejects.toBeInstanceOf(errors.JWKSNoMatchingKey);
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    expect(server.requests).toBe(2);
  });

  it('kid tak dikenal saat set basi menunggu pembaruan di latar yang sedang berjalan', async () => {
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, now, onRefresh });
    expect(await subjectOf(source, keyA.token)).toBe('uji-kunci-a');
    server.mode = { kind: 'keys', keys: [keyB.jwk] };
    clock += JWKS_MAX_AGE_MS;
    expect(await subjectOf(source, keyB.token)).toBe('uji-kunci-b');
    expect(server.requests).toBe(2);
  });

  it('galat pemilihan kunci selain kid tak dikenal diteruskan tanpa pengambilan ulang', async () => {
    const duplicate = { ...keyA.jwk, kid: 'ganda' };
    server.mode = { kind: 'keys', keys: [duplicate, { ...keyB.jwk, kid: 'ganda' }] };
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, now });
    await expect(
      source.getKey({ alg: 'ES256', kid: 'ganda' }, { payload: '', signature: '' }),
    ).rejects.toBeInstanceOf(errors.JWKSMultipleMatchingKeys);
    expect(server.requests).toBe(1);
  });

  it.each<[string, Mode, RegExp]>([
    ['status 503', { kind: 'status', status: 503 }, /HTTP 503/],
    ['status 204 tanpa body', { kind: 'status', status: 204 }, /HTTP 204/],
    ['pengalihan tidak diikuti', { kind: 'status', status: 302 }, /HTTP 302/],
    ['JSON bukan JWKS', { kind: 'body', body: '{"bukan":"jwks"}' }, /JSON Web Key Set malformed/],
    ['body bukan JSON', { kind: 'body', body: 'bukan json' }, /JSON/],
  ])('%s dianggap gagal dan tidak memuat set kunci', async (_name, mode, message) => {
    server.mode = mode;
    const source = createJwksKeySource(server.url, { timeoutMs: 2_000, now });
    const error = await source.refresh().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(JwksUnavailableError);
    expect((error as Error).message).toMatch(message);
    expect(source.isLoaded()).toBe(false);
  });

  it('pengambilan yang melewati batas waktu dianggap gagal', async () => {
    server.mode = { kind: 'hang' };
    const source = createJwksKeySource(server.url, { timeoutMs: 100, now, onRefresh });
    const error = await source.refresh().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(JwksUnavailableError);
    expect(((error as Error).cause as Error).name).toBe('TimeoutError');
    expect(outcomes).toEqual(['failure']);
  });

  it('server JWKS mati (koneksi ditolak) dianggap gagal', { timeout: 15_000 }, async () => {
    await server.stop();
    const source = createJwksKeySource(server.url, { timeoutMs: 10_000, now, onRefresh });
    const error = await source.refresh().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(JwksUnavailableError);
    expect((error as Error).message).toMatch(/fetch failed/);
    expect(outcomes).toEqual(['failure']);
    server = new FakeJwksServer();
    await server.start();
  });

  it('JwksUnavailableError menjelaskan penyebab yang bukan Error', () => {
    const error = new JwksUnavailableError('teks');
    expect(error.message).toBe('JWKS tidak dapat diambil: teks');
    expect(error.name).toBe('JwksUnavailableError');
    expect(error.cause).toBe('teks');
  });
});
