import { createHash } from 'node:crypto';
import {
  MANAGEMENT_PREFIX,
  PUBLICATION_ID_PATTERN,
  type BootstrapGrantResponse,
} from '@apihub/contracts';
import { POLICY_DENYLIST_KEY, POLICY_INVALIDATE_CHANNEL } from '@apihub/policy';
import { Redis } from 'ioredis';
import { SignJWT, decodeJwt } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadE2eEnv } from '../src/env.js';
import {
  bearer,
  clientToken,
  expectProblem,
  jsonPost,
  send,
  sleep,
  type HttpResult,
} from '../src/http.js';

/**
 * Uji R0 (SDD §12.3, §13.5) terhadap stack Compose `ci`. Berurutan: setiap blok memakai grant
 * yang dibuat lewat API-30 dan E2E-02 mencabutnya. Kasus token yang tidak dapat diterbitkan
 * Keycloak (kedaluwarsa, nbf di masa depan, tanpa azp) diuji di unit test Data Service.
 */
const env = loadE2eEnv();
const PATH = '/api/v1/publications';
const CONSUMER = 'e2e-consumer-production';
const ENTITLED_FIELDS = [
  'organization_ids',
  'publication_id',
  'publication_type',
  'publication_year',
  'title',
  'updated_at',
];
const REVOCATION_SLO_MS = 60_000;

const gateway = (path: string, init?: RequestInit) => send(`${env.gatewayUrl}${path}`, init);
const direct = (path: string, init?: RequestInit) => send(`${env.dataServiceUrl}${path}`, init);
const management = (path: string, init?: RequestInit) =>
  send(`${env.managementUrl}${MANAGEMENT_PREFIX}${path}`, init);

function bootstrapRequest(reason: string) {
  return {
    application: {
      slug: 'e2e-consumer',
      name: 'Konsumen uji E2E',
      organization_code: 'TRIN',
      purpose: 'Uji end-to-end otomatis Walking Skeleton R0 di stack ci.',
      owner_email: 'pemilik-e2e@example.org',
    },
    environment: 'production',
    product: 'publication-records',
    scopes: ['publication.records.read'],
    resources: {
      publications: {
        fields: ENTITLED_FIELDS,
        constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
      },
    },
    valid_until: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    reason,
  };
}

/** Menunggu sampai panggilan memberi status yang diharapkan; mengembalikan lama tunggu (ms). */
async function waitForStatus(
  call: () => Promise<HttpResult>,
  status: number,
  timeoutMs: number,
): Promise<number> {
  const started = Date.now();
  let last: HttpResult | undefined;
  while (Date.now() - started < timeoutMs) {
    last = await call();
    if (last.status === status) return Date.now() - started;
    await sleep(250);
  }
  throw new Error(
    `Status ${status} tidak tercapai dalam ${timeoutMs} ms (terakhir ${last?.status}).`,
  );
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

describe('Walking Skeleton R0', () => {
  let adminToken: string;
  let consumerToken: string;
  let grantId: string;
  let redis: Redis;
  const read = (path = PATH, token = consumerToken) => gateway(path, bearer(token));

  async function bootstrap(reason: string): Promise<BootstrapGrantResponse> {
    const result = await management(
      '/admin/bootstrap-grants',
      jsonPost(adminToken, bootstrapRequest(reason)),
    );
    expect(result.status, result.text.slice(0, 400)).toBe(201);
    return result.body as BootstrapGrantResponse;
  }

  async function grantAction(
    action: 'suspend' | 'resume' | 'revoke',
    id: string,
  ): Promise<HttpResult> {
    return management(
      `/grants/${id}/${action}`,
      jsonPost(adminToken, { reason: `Uji E2E: ${action} grant konsumen.` }),
    );
  }

  beforeAll(async () => {
    redis = new Redis(env.redisUrl, {
      username: env.redisUsername,
      password: env.redisPassword,
      maxRetriesPerRequest: 1,
    });
    adminToken = await clientToken(env.portalTokenUrl, 'apihub-e2e', env.adminSecret);
    consumerToken = await clientToken(env.tokenUrl, CONSUMER, env.consumerSecret);
    const created = await bootstrap('Grant uji E2E-01 sampai NT-07 untuk R0.');
    grantId = created.grant.id;
    expect(created.grant).toMatchObject({
      status: 'active',
      keycloak_client_id: CONSUMER,
      environment: 'production',
    });
    await waitForStatus(() => read(), 200, 30_000);
  });

  afterAll(async () => {
    await redis.srem(POLICY_DENYLIST_KEY, CONSUMER);
    await redis.publish(POLICY_INVALIDATE_CHANNEL, CONSUMER);
    await redis.quit();
  });

  describe('E2E-01 dan NT-04 dasar', () => {
    it('200 lewat gateway dengan amplop standar, X-Request-ID, RateLimit-*, dan hanya field ter-entitle', async () => {
      const result = await gateway(
        `${PATH}?page_size=5`,
        bearer(consumerToken, { 'X-Request-ID': 'e2e-01-korelasi-0001' }),
      );
      expect(result.status, result.text.slice(0, 300)).toBe(200);
      expect(result.headers.get('x-request-id')).toBe('e2e-01-korelasi-0001');
      expect(result.headers.get('ratelimit-limit')).toMatch(/^\d+$/);
      expect(result.headers.get('ratelimit-remaining')).toMatch(/^\d+$/);
      expect(result.headers.get('ratelimit-reset')).toMatch(/^\d+$/);
      expect(result.headers.get('cache-control')).toBe('no-store');
      const body = result.body as {
        data: Record<string, unknown>[];
        meta: Record<string, unknown>;
        request_id: string;
      };
      expect(body.request_id).toBe('e2e-01-korelasi-0001');
      expect(body.meta).toMatchObject({ page_size: 5, next_cursor: expect.any(String) });
      expect(body.data.length).toBeGreaterThan(0);
      for (const record of body.data) {
        expect(Object.keys(record).every((field) => ENTITLED_FIELDS.includes(field))).toBe(true);
        expect(record['publication_id']).toMatch(PUBLICATION_ID_PATTERN);
        expect(record['organization_ids']).toContain('TRIN');
      }
    });

    it('kursor menelusuri halaman berikutnya tanpa duplikat dan tetap dalam batas grant', async () => {
      const first = (await read(`${PATH}?page_size=50`)).body as {
        data: { publication_id: string }[];
        meta: { next_cursor: string };
      };
      const second = await read(
        `${PATH}?page_size=50&cursor=${encodeURIComponent(first.meta.next_cursor)}`,
      );
      expect(second.status).toBe(200);
      const ids = (
        second.body as { data: { publication_id: string; organization_ids: string[] }[] }
      ).data;
      expect(
        ids.some((record) =>
          first.data.some((seen) => seen.publication_id === record.publication_id),
        ),
      ).toBe(false);
      expect(ids.every((record) => record.organization_ids.includes('TRIN'))).toBe(true);
    });

    it('filter organisasi di luar batas grant: 200 kosong (NT-03 dasar)', async () => {
      const result = await read(`${PATH}?organization_id=TMS`);
      expect(result.status).toBe(200);
      expect((result.body as { data: unknown[] }).data).toEqual([]);
    });

    it('fields di luar entitlement ditolak 403 FIELD_NOT_ENTITLED', async () => {
      expectProblem(await read(`${PATH}?fields=title,authors`), 403, 'FIELD_NOT_ENTITLED');
    });
  });

  describe('NT-07 validasi parameter', () => {
    it.each([
      ['parameter tak dikenal', `${PATH}?bogus=1`, 'UNKNOWN_PARAMETER'],
      ['page_size >100', `${PATH}?page_size=101`, 'INVALID_PARAMETER'],
      ['year_from > year_to', `${PATH}?year_from=2026&year_to=2020`, 'INVALID_PARAMETER'],
      ['string terlalu panjang', `${PATH}?organization_id=${'A'.repeat(40)}`, 'INVALID_PARAMETER'],
      [
        'kursor diubah',
        `${PATH}?cursor=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB`,
        'INVALID_CURSOR',
      ],
    ])('%s menjadi 400', async (_name, path, code) => {
      const result = await read(path);
      expectProblem(result, 400, code);
      expect(result.text).not.toContain('AAAAAAAAAAAAAAAAAAAA');
    });
  });

  describe('NT-01 dan NT-06 token', () => {
    async function expectRejected(token: string | undefined): Promise<void> {
      const init = token === undefined ? {} : bearer(token);
      const viaGateway = await gateway(PATH, init);
      expect(viaGateway.status, `gateway: ${viaGateway.text.slice(0, 200)}`).toBe(401);
      expectProblem(await direct(PATH, init), 401, 'INVALID_TOKEN');
    }

    it('tanpa token', async () => {
      await expectRejected(undefined);
    });

    it('audience lain (client tanpa audience api-hub-data)', async () => {
      await expectRejected(
        await clientToken(env.tokenUrl, 'e2e-noaudience-production', env.consumerSecret),
      );
    });

    it('umur token >900 detik', async () => {
      const token = await clientToken(env.tokenUrl, 'e2e-longlived-production', env.consumerSecret);
      const claims = decodeJwt(token);
      expect((claims.exp ?? 0) - (claims.iat ?? 0)).toBeGreaterThan(900);
      await expectRejected(token);
    });

    it('tanda tangan diubah', async () => {
      const [header, payload] = consumerToken.split('.');
      const forged = createHash('sha256').update('palsu').digest('base64url');
      await expectRejected(`${header}.${payload}.${forged}`);
    });

    it('alg none dan HS256', async () => {
      const claims = decodeJwt(consumerToken);
      await expectRejected(`${base64url({ alg: 'none', typ: 'JWT' })}.${base64url(claims)}.`);
      const hmac = await new SignJWT(claims)
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .sign(new TextEncoder().encode('kunci-bersama-palsu-yang-cukup-panjang-untuk-hs256'));
      await expectRejected(hmac);
    });

    it('NT-06: token realm portal ke data plane, token data plane ke Management API', async () => {
      await expectRejected(adminToken);
      expect(
        (await management('/admin/bootstrap-grants', jsonPost(consumerToken, {}))).status,
      ).toBe(401);
    });
  });

  describe('NT-02 otorisasi', () => {
    it('scope token kurang menjadi 403', async () => {
      const token = await clientToken(env.tokenUrl, 'e2e-noscope-production', env.consumerSecret);
      const viaGateway = await gateway(PATH, bearer(token));
      expect(viaGateway.status).toBe(403);
      expectProblem(await direct(PATH, bearer(token)), 403, 'INSUFFICIENT_SCOPE');
    });

    it('client tanpa grant menjadi 403 NO_ACTIVE_GRANT', async () => {
      const token = await clientToken(env.tokenUrl, 'e2e-nogrant-production', env.consumerSecret);
      expectProblem(await gateway(PATH, bearer(token)), 403, 'NO_ACTIVE_GRANT');
    });

    it('grant suspended menjadi 403 GRANT_INACTIVE lalu pulih setelah resume', async () => {
      expect((await grantAction('suspend', grantId)).status).toBe(200);
      await waitForStatus(() => read(), 403, REVOCATION_SLO_MS);
      expectProblem(await read(), 403, 'GRANT_INACTIVE');
      expect((await grantAction('resume', grantId)).status).toBe(200);
      await waitForStatus(() => read(), 200, REVOCATION_SLO_MS);
    });

    it('client di daftar tolak darurat menjadi 403 CLIENT_DISABLED', async () => {
      await redis.sadd(POLICY_DENYLIST_KEY, CONSUMER);
      await redis.publish(POLICY_INVALIDATE_CHANNEL, CONSUMER);
      await waitForStatus(() => read(), 403, 10_000);
      expectProblem(await read(), 403, 'CLIENT_DISABLED');
      await redis.srem(POLICY_DENYLIST_KEY, CONSUMER);
      await redis.publish(POLICY_INVALIDATE_CHANNEL, CONSUMER);
      await waitForStatus(() => read(), 200, 10_000);
    });
  });

  describe('E2E-02 pencabutan', () => {
    it('grant dicabut admin: token lama ditolak 403 dalam ≤60 detik', async () => {
      expect((await read()).status).toBe(200);
      const revoked = await grantAction('revoke', grantId);
      expect(revoked.status, revoked.text.slice(0, 300)).toBe(200);
      const elapsed = await waitForStatus(() => read(), 403, REVOCATION_SLO_MS);
      console.info(
        `[E2E-02] waktu efektif pencabutan: ${elapsed} ms (SLO ${REVOCATION_SLO_MS} ms)`,
      );
      expect(elapsed).toBeLessThanOrEqual(REVOCATION_SLO_MS);
      expect(((await read()).body as { code: string }).code).toMatch(
        /^(NO_ACTIVE_GRANT|GRANT_INACTIVE)$/,
      );
    });
  });

  describe.runIf(env.toxiproxyUrl)('RS-03 sumber lambat lalu mati', () => {
    const proxy = () => `${env.toxiproxyUrl}/proxies/mock-source`;

    beforeAll(async () => {
      grantId = (await bootstrap('Grant uji RS-03 setelah pencabutan E2E-02.')).grant.id;
      await waitForStatus(() => read(), 200, 30_000);
    });

    afterAll(async () => {
      await send(`${proxy()}/toxics/lambat`, { method: 'DELETE' });
      await send(proxy(), { method: 'POST', body: JSON.stringify({ enabled: true }) });
      await grantAction('revoke', grantId);
    });

    it('sumber lambat menjadi 504 UPSTREAM_TIMEOUT', async () => {
      const added = await send(`${proxy()}/toxics`, {
        method: 'POST',
        body: JSON.stringify({
          name: 'lambat',
          type: 'latency',
          stream: 'downstream',
          attributes: { latency: 4_500 },
        }),
      });
      expect(added.status).toBe(200);
      expectProblem(await read(), 504, 'UPSTREAM_TIMEOUT');
      await send(`${proxy()}/toxics/lambat`, { method: 'DELETE' });
    });

    it('sumber mati menjadi 503 UPSTREAM_UNAVAILABLE dengan Retry-After, lalu circuit terbuka', async () => {
      expect(
        (await send(proxy(), { method: 'POST', body: JSON.stringify({ enabled: false }) })).status,
      ).toBe(200);
      const first = await read();
      expectProblem(first, 503, 'UPSTREAM_UNAVAILABLE');
      expect(first.headers.get('retry-after')).toMatch(/^\d+$/);
      for (let attempt = 0; attempt < 12; attempt += 1) await read();
      const started = Date.now();
      const open = await read();
      expectProblem(open, 503, 'UPSTREAM_UNAVAILABLE');
      expect(open.headers.get('retry-after')).toBe('30');
      expect(Date.now() - started).toBeLessThan(1_000);
    });
  });
});
