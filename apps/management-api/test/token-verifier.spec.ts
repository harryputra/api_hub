import { createJwksKeySource, JWKS_MAX_AGE_MS, type JwksRefreshOutcome } from '@apihub/jwks';
import { SignJWT, base64url } from 'jose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TokenVerificationError, TokenVerifier } from '../src/auth/token-verifier.js';
import {
  AUDIENCE,
  createTestKeys,
  ISSUER,
  startJwksServer,
  type JwksServer,
  type TestKeys,
} from './support.js';

async function failureOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof TokenVerificationError) return error.failure;
    throw error;
  }
  return 'accepted';
}

describe('TokenVerifier (SDD §8.1, NT-06)', () => {
  let keys: TestKeys;
  let verifier: TokenVerifier;

  beforeAll(async () => {
    keys = await createTestKeys();
    verifier = new TokenVerifier({ issuer: ISSUER, audience: AUDIENCE }, keys.getKey);
  });

  it('menerima token realm portal dan menormalkan surel', async () => {
    const token = await keys.sign({
      sub: 'kc-1',
      email: 'Admin@Demo.Test',
      email_verified: true,
      name: 'Admin',
    });
    await expect(verifier.verify(token)).resolves.toEqual({
      subject: 'kc-1',
      authorizedParty: 'apihub-admin-cli',
      email: 'admin@demo.test',
      emailVerified: true,
      name: 'Admin',
    });
  });

  it.each([
    ['issuer realm apihub-clients', { iss: 'http://keycloak.test/realms/apihub-clients' }],
    ['audience lain', { aud: 'api-hub-data' }],
    ['token ID (typ ID)', { typ: 'ID' }],
    ['tanpa typ', { typ: undefined }],
    ['sub kosong', { sub: '' }],
  ])('menolak %s', async (_name, claims) => {
    const token = await keys.sign({ sub: 'kc-1', ...claims });
    expect(await failureOf(verifier.verify(token))).toBe('invalid');
  });

  it('menolak token kedaluwarsa melewati toleransi 30 detik dan token tanpa exp', async () => {
    const issuedAt = Math.floor(Date.now() / 1000) - 400;
    const expired = await keys.sign({ sub: 'kc-1' }, { issuedAt, lifetimeSeconds: 300 });
    expect(await failureOf(verifier.verify(expired))).toBe('invalid');
    const noExp = await keys.sign({ sub: 'kc-1' }, { omit: ['exp'] });
    expect(await failureOf(verifier.verify(noExp))).toBe('invalid');
  });

  it('menolak alg none dan HS256', async () => {
    const header = base64url.encode(JSON.stringify({ alg: 'none', typ: 'JWT' }));
    const payload = base64url.encode(
      JSON.stringify({
        iss: ISSUER,
        aud: AUDIENCE,
        sub: 'kc-1',
        typ: 'Bearer',
        iat: 1,
        exp: 9_999_999_999,
      }),
    );
    expect(await failureOf(verifier.verify(`${header}.${payload}.`))).toBe('invalid');
    const hmac = await new SignJWT({ iss: ISSUER, aud: AUDIENCE, sub: 'kc-1', typ: 'Bearer' })
      .setProtectedHeader({ alg: 'HS256', kid: 'portal-test-key' })
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('kunci-bersama-palsu-yang-cukup-panjang-untuk-hs256'));
    expect(await failureOf(verifier.verify(hmac))).toBe('invalid');
  });

  it('kid tak dikenal menjadi no_matching_key', async () => {
    const token = await keys.sign({ sub: 'kc-1' }, { keyId: 'kunci-lain' });
    expect(await failureOf(verifier.verify(token))).toBe('no_matching_key');
  });

  describe('JWKS jarak jauh', () => {
    let server: JwksServer;

    beforeAll(async () => {
      server = await startJwksServer(keys.jwk);
    });

    afterAll(async () => {
      await server.close();
    });

    it('mengambil JWKS sekali lalu memakai cache', async () => {
      const remote = new TokenVerifier(
        { issuer: ISSUER, audience: AUDIENCE },
        createJwksKeySource(server.url, { timeoutMs: 5_000 }).getKey,
      );
      for (let index = 0; index < 3; index += 1) {
        await expect(remote.verify(await keys.sign({ sub: `kc-${index}` }))).resolves.toMatchObject(
          {
            subject: `kc-${index}`,
          },
        );
      }
      expect(server.requestCount()).toBe(1);
    });

    it('T-1: token sah tetap diterima saat Keycloak mati melewati umur cache JWKS', async () => {
      const portal = await startJwksServer(keys.jwk);
      let clock = 0;
      const outcomes: JwksRefreshOutcome[] = [];
      const source = createJwksKeySource(portal.url, {
        timeoutMs: 5_000,
        now: () => clock,
        onRefresh: (outcome) => outcomes.push(outcome),
      });
      const remote = new TokenVerifier({ issuer: ISSUER, audience: AUDIENCE }, source.getKey);
      await expect(remote.verify(await keys.sign({ sub: 'kc-1' }))).resolves.toMatchObject({
        subject: 'kc-1',
      });

      await portal.close();
      clock += JWKS_MAX_AGE_MS;
      await expect(remote.verify(await keys.sign({ sub: 'kc-2' }))).resolves.toMatchObject({
        subject: 'kc-2',
      });
      await vi.waitFor(() => expect(outcomes).toEqual(['success', 'failure']), { timeout: 10_000 });
      await expect(remote.verify(await keys.sign({ sub: 'kc-3' }))).resolves.toMatchObject({
        subject: 'kc-3',
      });
    });

    it('penyedia identitas tidak terjangkau tanpa set kunci menjadi jwks_unavailable', async () => {
      const unreachable = new TokenVerifier(
        { issuer: ISSUER, audience: AUDIENCE },
        createJwksKeySource('http://127.0.0.1:9/certs', { timeoutMs: 5_000 }).getKey,
      );
      expect(await failureOf(unreachable.verify(await keys.sign({ sub: 'kc-1' })))).toBe(
        'jwks_unavailable',
      );
    });
  });

  it('galat sumber kunci yang bukan dari token maupun JWKS diteruskan apa adanya', async () => {
    const bug = new TypeError('bug sumber kunci');
    const broken = new TokenVerifier({ issuer: ISSUER, audience: AUDIENCE }, () =>
      Promise.reject(bug),
    );
    await expect(broken.verify(await keys.sign({ sub: 'kc-1' }))).rejects.toBe(bug);
  });
});
