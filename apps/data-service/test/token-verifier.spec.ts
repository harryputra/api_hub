import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createJwksKeySource,
  JWKS_COOLDOWN_MS,
  JWKS_MAX_AGE_MS,
  JwksUnavailableError,
  type JwksRefreshOutcome,
} from '@apihub/jwks';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TokenVerifier, type TokenRejectReason } from '../src/auth/token-verifier.js';
import { AUDIENCE, CLIENT_ID, createTestKeys, ISSUER, SCOPE, type TestKeys } from './support.js';

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

describe('TokenVerifier (NT-01)', () => {
  let keys: TestKeys;
  let verifier: TokenVerifier;
  const now = () => Math.floor(Date.now() / 1000);

  beforeAll(async () => {
    keys = await createTestKeys();
    verifier = new TokenVerifier(keys.source.getKey, ISSUER, AUDIENCE);
  });

  async function rejection(authorization: string | undefined): Promise<TokenRejectReason> {
    const result = await verifier.verify(authorization);
    if (result.ok) throw new Error('Token seharusnya ditolak.');
    return result.reason;
  }

  it('menerima token sah dan mengembalikan azp serta scope', async () => {
    const result = await verifier.verify(`Bearer ${await keys.sign()}`);
    expect(result).toEqual({
      ok: true,
      token: { azp: CLIENT_ID, scopes: new Set(['profile', SCOPE]), expiresAt: expect.any(Number) },
    });
  });

  it('skema Bearer tidak peka huruf besar-kecil', async () => {
    expect((await verifier.verify(`bearer ${await keys.sign()}`)).ok).toBe(true);
  });

  it('menolak header kosong, skema lain, dan token terlalu panjang', async () => {
    expect(await rejection(undefined)).toBe('missing');
    expect(await rejection('')).toBe('missing');
    expect(await rejection('Basic dXNlcjpwYXNz')).toBe('malformed');
    expect(await rejection(`Bearer ${'a'.repeat(9_000)}`)).toBe('malformed');
    expect(await rejection('Bearer bukan.jwt')).toBe('malformed');
  });

  it('menolak token kedaluwarsa melewati toleransi 30 detik', async () => {
    const token = await keys.sign({}, { issuedAt: now() - 400, lifetimeSeconds: 300 });
    expect(await rejection(`Bearer ${token}`)).toBe('expired');
  });

  it('menerima token yang baru kedaluwarsa dalam toleransi 30 detik', async () => {
    const token = await keys.sign({}, { issuedAt: now() - 310, lifetimeSeconds: 300 });
    expect((await verifier.verify(`Bearer ${token}`)).ok).toBe(true);
  });

  it('menolak nbf di masa depan', async () => {
    expect(await rejection(`Bearer ${await keys.sign({ nbf: now() + 120 })}`)).toBe(
      'not_yet_valid',
    );
  });

  it('menolak issuer lain (termasuk realm portal, NT-06) dan audience lain', async () => {
    const portal = await keys.sign({ iss: 'http://gateway.test/realms/apihub-portal' });
    expect(await rejection(`Bearer ${portal}`)).toBe('claims');
    expect(await rejection(`Bearer ${await keys.sign({ aud: 'api-hub-management' })}`)).toBe(
      'claims',
    );
  });

  it('menolak tanda tangan yang diubah', async () => {
    const token = await keys.sign();
    const [header, payload, signature] = token.split('.');
    const forged = base64url({
      ...JSON.parse(Buffer.from(payload ?? '', 'base64url').toString()),
      scope: 'admin',
    });
    expect(await rejection(`Bearer ${header}.${forged}.${signature}`)).toBe('signature');
  });

  it('menolak alg none dan HS256', async () => {
    const claims = {
      iss: ISSUER,
      aud: AUDIENCE,
      azp: CLIENT_ID,
      typ: 'Bearer',
      iat: now(),
      exp: now() + 300,
    };
    const unsigned = `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url(claims)}.`;
    expect(await rejection(`Bearer ${unsigned}`)).toBe('algorithm');
    const hmac = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', kid: 'test-key' })
      .sign(new TextEncoder().encode('rahasia-bersama-yang-cukup-panjang-untuk-hs256'));
    expect(await rejection(`Bearer ${hmac}`)).toBe('algorithm');
  });

  it('menolak token tanpa azp, tanpa iat, dan typ selain Bearer', async () => {
    expect(await rejection(`Bearer ${await keys.sign({}, { omit: ['azp'] })}`)).toBe('claims');
    expect(await rejection(`Bearer ${await keys.sign({}, { omit: ['iat'] })}`)).toBe('claims');
    expect(await rejection(`Bearer ${await keys.sign({ typ: 'ID' })}`)).toBe('typ');
  });

  it('menolak umur token lebih dari 900 detik', async () => {
    expect(await rejection(`Bearer ${await keys.sign({}, { lifetimeSeconds: 1_200 })}`)).toBe(
      'lifetime',
    );
  });

  it('menolak kid tak dikenal dan menandai kunci tidak tersedia bila JWKS gagal', async () => {
    const other = await generateKeyPair('RS256');
    const unknownKid = await new SignJWT({
      iss: ISSUER,
      aud: AUDIENCE,
      azp: CLIENT_ID,
      typ: 'Bearer',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'kunci-lain' })
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(other.privateKey);
    expect(await rejection(`Bearer ${unknownKid}`)).toBe('unknown_key');
    for (const failure of [
      new JwksUnavailableError(new TypeError('fetch failed')),
      new Error('bug'),
    ]) {
      const offline = new TokenVerifier(() => Promise.reject(failure), ISSUER, AUDIENCE);
      const result = await offline.verify(`Bearer ${await keys.sign()}`);
      expect(result).toEqual({ ok: false, reason: 'keys_unavailable' });
    }
  });

  it('menolak azp terlalu panjang', async () => {
    expect(await rejection(`Bearer ${await keys.sign({ azp: 'x'.repeat(256) })}`)).toBe('claims');
  });
});

describe('TokenVerifier dengan JWKS Keycloak jarak jauh (T-1 PoC ADR-001)', () => {
  let server: Server;
  let body = '{}';
  /** `false` meniru Keycloak mati: koneksi diputus sebelum ada respons. */
  let available = true;
  let jwksUrl = '';

  beforeAll(async () => {
    server = createServer((_req, res) => {
      if (!available) {
        res.socket?.destroy();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    jwksUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/certs`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('token sah tetap diterima saat JWKS mati melewati umur cache 10 menit', async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    body = JSON.stringify({
      keys: [{ ...(await exportJWK(publicKey)), kid: 'es-key', alg: 'ES256', use: 'sig' }],
    });
    available = true;
    let clock = 0;
    const outcomes: JwksRefreshOutcome[] = [];
    const remote = createJwksKeySource(jwksUrl, {
      timeoutMs: 2_000,
      now: () => clock,
      onRefresh: (outcome) => outcomes.push(outcome),
    });
    await remote.refresh();
    const verifier = new TokenVerifier(remote.getKey, ISSUER, AUDIENCE);
    const jwt = await new SignJWT({
      iss: ISSUER,
      aud: AUDIENCE,
      azp: CLIENT_ID,
      typ: 'Bearer',
      scope: SCOPE,
    })
      .setProtectedHeader({ alg: 'ES256', kid: 'es-key' })
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);

    available = false;
    clock += JWKS_MAX_AGE_MS;
    expect((await verifier.verify(`Bearer ${jwt}`)).ok).toBe(true);
    await vi.waitFor(() => expect(outcomes).toEqual(['success', 'failure']));
    clock += JWKS_COOLDOWN_MS;
    expect((await verifier.verify(`Bearer ${jwt}`)).ok).toBe(true);
    await vi.waitFor(() => expect(outcomes).toEqual(['success', 'failure', 'failure']));
    expect(remote.isLoaded()).toBe(true);
  });

  it('tanpa set kunci, JWKS rusak membuat token ditolak sebagai kunci tidak tersedia', async () => {
    body = '{"bukan":"jwks"}';
    available = true;
    const remote = createJwksKeySource(jwksUrl, { timeoutMs: 2_000 });
    await expect(remote.refresh()).rejects.toBeInstanceOf(JwksUnavailableError);
    const keys = await createTestKeys();
    const result = await new TokenVerifier(remote.getKey, ISSUER, AUDIENCE).verify(
      `Bearer ${await keys.sign()}`,
    );
    expect(result).toEqual({ ok: false, reason: 'keys_unavailable' });
  });
});
