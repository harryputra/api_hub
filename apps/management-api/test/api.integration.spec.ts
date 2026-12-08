import { randomBytes } from 'node:crypto';
import {
  E2E_ADMIN_SUBJECT,
  type BootstrapGrantRequest,
  type BootstrapGrantResponse,
  type GrantSummary,
} from '@apihub/contracts';
import {
  createPolicyRedis,
  createPrismaClient,
  DEMO_EMAIL_DOMAIN,
  newId,
  seedDemo,
  seedEssential,
  verifyAuditChain,
  type PolicyRedis,
  type PrismaClient,
} from '@apihub/db';
import {
  createTestDatabase,
  integrationEnabled,
  REDIS_URL,
  type TestDatabase,
} from '@apihub/db/testing';
import { parseClientPolicy, POLICY_META_KEY, policyKey, type ClientPolicy } from '@apihub/policy';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PolicyPublisher } from '../src/policy/policy-publisher.js';
import {
  counterValue,
  createTestApp,
  createTestKeys,
  redisUrlWithDatabase,
  testConfig,
  testRuntime,
  type TestApp,
  type TestKeys,
} from './support.js';

/** Basis data Redis khusus berkas ini; paket lain memakai indeks berbeda. */
const REDIS_DATABASE = 14;
const PREFIX = '/management/v1';
const DASHBOARD_CLIENT = 'dashboard-kinerja-dosen-sandbox';
const E2E_CLIENT = 'e2e-consumer-production';

type Person =
  | 'root'
  | 'admin'
  | 'data-owner.publikasi'
  | 'operator'
  | 'auditor'
  | 'pemilik.dashboard'
  | 'pemilik.sinta';

function bootstrapBody(overrides: Partial<BootstrapGrantRequest> = {}): BootstrapGrantRequest {
  return {
    application: {
      slug: 'e2e-consumer',
      name: 'Konsumen uji integrasi',
      organization_code: 'TRIN',
      purpose: 'Uji integrasi Management API dengan data sintetis.',
      owner_email: 'pemilik-e2e@example.org',
    },
    environment: 'production',
    product: 'publication-records',
    scopes: ['publication.records.read'],
    resources: {
      publications: {
        fields: ['organization_ids', 'publication_id', 'publication_year', 'title', 'updated_at'],
        constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
      },
    },
    valid_until: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    reason: 'Grant uji integrasi Management API R0.',
    ...overrides,
  };
}

describe.runIf(integrationEnabled)('Management API (integrasi PostgreSQL + Valkey)', () => {
  let db: TestDatabase;
  let owner: PrismaClient;
  let prisma: PrismaClient;
  let redis: PolicyRedis;
  let keys: TestKeys;
  let testApp: TestApp;
  let dashboardAppId: string;
  let dashboardGrantId: string;

  const http = () => request(testApp.app.getHttpServer());
  const tokenFor = (person: Person, extra: Record<string, unknown> = {}) =>
    keys.sign({
      sub: `kc-${person}`,
      email: `${person}@${DEMO_EMAIL_DOMAIN}`,
      email_verified: true,
      ...extra,
    });
  const get = async (path: string, person: Person) =>
    http()
      .get(`${PREFIX}${path}`)
      .set('Authorization', `Bearer ${await tokenFor(person)}`);
  const post = async (path: string, person: Person, body: unknown) =>
    http()
      .post(`${PREFIX}${path}`)
      .set('Authorization', `Bearer ${await tokenFor(person)}`)
      .send(body as object);
  const act = (
    action: string,
    grantId: string,
    person: Person,
    body: Record<string, unknown> = {},
  ) =>
    post(`/grants/${grantId}/${action}`, person, {
      reason: `Uji integrasi: aksi ${action} grant.`,
      ...body,
    });

  async function snapshot(clientId: string): Promise<ClientPolicy | null> {
    const raw = await redis.get(policyKey(clientId));
    return raw ? parseClientPolicy(raw) : null;
  }

  beforeAll(async () => {
    db = await createTestDatabase();
    owner = createPrismaClient({ connectionString: db.urlFor('apihub_owner') });
    await seedEssential(owner, { adminEmail: `root@${DEMO_EMAIL_DOMAIN}` });
    await seedDemo(owner);
    const dashboard = await owner.application.findUniqueOrThrow({
      where: { slug: 'dashboard-kinerja-dosen' },
    });
    dashboardAppId = dashboard.id;
    dashboardGrantId = (
      await owner.accessGrant.findFirstOrThrow({ where: { applicationId: dashboard.id } })
    ).id;

    prisma = createPrismaClient({
      connectionString: db.urlFor('apihub_mgmt'),
      applicationName: 'management-api-test',
    });
    redis = createPolicyRedis({ url: redisUrlWithDatabase(REDIS_URL ?? '', REDIS_DATABASE) });
    await redis.flushdb();
    keys = await createTestKeys();
    testApp = await createTestApp(testConfig(), testRuntime(prisma, redis, keys.getKey));
  });

  afterAll(async () => {
    await testApp?.app.close();
    await redis?.quit();
    await prisma?.$disconnect();
    await owner?.$disconnect();
    await db?.drop();
  });

  describe('HTTP dasar', () => {
    it('GET /api/health tanpa token: 200 dengan header keamanan', async () => {
      const response = await http().get('/api/health');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(response.headers['x-powered-by']).toBeUndefined();
    });

    it('rute tak dikenal menjadi 404 Problem Details', async () => {
      const response = await http().get(`${PREFIX}/tidak-ada`);
      expect(response.status).toBe(404);
      expect(response.headers['content-type']).toContain('application/problem+json');
      expect(response.body).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    });

    it('tanpa Bearer: 401 INVALID_TOKEN, WWW-Authenticate, request ID dikembalikan', async () => {
      const response = await http()
        .get(`${PREFIX}/grants/${dashboardGrantId}`)
        .set('X-Request-ID', 'uji-korelasi-0001');
      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toContain('Bearer');
      expect(response.headers['x-request-id']).toBe('uji-korelasi-0001');
      expect(response.body).toEqual({
        type: 'https://api.test/problems/invalid-token',
        title: 'Invalid token',
        status: 401,
        detail: expect.any(String),
        code: 'INVALID_TOKEN',
        request_id: 'uji-korelasi-0001',
      });
    });

    it.each([
      [
        'issuer realm apihub-clients (NT-06)',
        { iss: 'http://keycloak.test/realms/apihub-clients' },
      ],
      ['audience data plane', { aud: 'api-hub-data' }],
      ['token ID', { typ: 'ID' }],
    ])('menolak token %s dengan 401', async (_name, claims) => {
      const token = await tokenFor('root', claims);
      const response = await http()
        .get(`${PREFIX}/grants/${dashboardGrantId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(401);
      expect(response.body.code).toBe('INVALID_TOKEN');
    });

    it('header Authorization rusak menjadi 401', async () => {
      const response = await http()
        .get(`${PREFIX}/grants/${dashboardGrantId}`)
        .set('Authorization', 'Basic abc');
      expect(response.status).toBe(401);
    });
  });

  describe('identitas pengguna', () => {
    it('surel terverifikasi mengikat sub ke pengguna terdaftar, sekali saja, dengan audit', async () => {
      const first = await get(`/grants/${dashboardGrantId}`, 'root');
      expect(first.status).toBe(200);
      const root = await owner.user.findUniqueOrThrow({
        where: { email: `root@${DEMO_EMAIL_DOMAIN}` },
      });
      expect(root.keycloakSub).toBe('kc-root');
      expect(root.lastLoginAt).not.toBeNull();
      const audit = await owner.auditEvent.findFirst({
        where: { action: 'user.identity_linked', targetId: root.id },
      });
      expect(audit).not.toBeNull();

      const impostor = await keys.sign({
        sub: 'kc-lain',
        email: `root@${DEMO_EMAIL_DOMAIN}`,
        email_verified: true,
      });
      const denied = await http()
        .get(`${PREFIX}/grants/${dashboardGrantId}`)
        .set('Authorization', `Bearer ${impostor}`);
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('FORBIDDEN');
    });

    it('surel belum terverifikasi atau pengguna tak terdaftar: 403', async () => {
      const unverified = await keys.sign({
        sub: 'kc-x1',
        email: `admin@${DEMO_EMAIL_DOMAIN}`,
        email_verified: false,
      });
      const unknown = await keys.sign({ sub: 'kc-x2' });
      for (const token of [unverified, unknown]) {
        const response = await http()
          .get(`${PREFIX}/grants/${dashboardGrantId}`)
          .set('Authorization', `Bearer ${token}`);
        expect(response.status).toBe(403);
        expect(response.body.detail).toContain('belum terdaftar');
      }
    });

    it('service account apihub-e2e (sub tetap, tanpa surel) dikenali lewat sub sebagai platform_admin', async () => {
      const before = await owner.user.findUniqueOrThrow({
        where: { keycloakSub: E2E_ADMIN_SUBJECT },
      });
      expect(before.lastLoginAt).toBeNull();
      const token = await keys.sign({ sub: E2E_ADMIN_SUBJECT, azp: 'apihub-e2e' });
      const response = await http()
        .get(`${PREFIX}/applications/${dashboardAppId}/grants`)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(200);
      const after = await owner.user.findUniqueOrThrow({ where: { id: before.id } });
      expect(after.lastLoginAt).not.toBeNull();
    });

    it('pengguna nonaktif: 403', async () => {
      const organization = await owner.organization.findUniqueOrThrow({ where: { code: 'TRIN' } });
      await owner.user.create({
        data: {
          id: newId(),
          email: `nonaktif@${DEMO_EMAIL_DOMAIN}`,
          displayName: 'Pengguna nonaktif (sintetis)',
          organizationId: organization.id,
          keycloakSub: 'kc-nonaktif',
          status: 'disabled',
        },
      });
      const token = await keys.sign({ sub: 'kc-nonaktif' });
      const response = await http()
        .get(`${PREFIX}/grants/${dashboardGrantId}`)
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(403);
      expect(response.body.detail).toContain('dinonaktifkan');
    });
  });

  describe('API-30 grant bootstrap', () => {
    it('hanya platform_admin (operator 403)', async () => {
      const response = await post('/admin/bootstrap-grants', 'operator', bootstrapBody());
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('FORBIDDEN');
    });

    it('body tidak valid, JSON rusak, dan body >64 KB menjadi 400 INVALID_BODY', async () => {
      const invalid = await post('/admin/bootstrap-grants', 'root', {
        ...bootstrapBody(),
        environment: 'staging',
      });
      expect(invalid.status).toBe(400);
      expect(invalid.body).toMatchObject({ code: 'INVALID_BODY' });
      expect(invalid.body.detail).toContain('environment');

      const token = await tokenFor('root');
      const malformed = await http()
        .post(`${PREFIX}/admin/bootstrap-grants`)
        .set('Authorization', `Bearer ${token}`)
        .set('Content-Type', 'application/json')
        .send('{"application": ');
      expect(malformed.status).toBe(400);
      expect(malformed.body.code).toBe('INVALID_BODY');
      expect(malformed.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]{8,128}$/);

      const huge = await http()
        .post(`${PREFIX}/admin/bootstrap-grants`)
        .set('Authorization', `Bearer ${token}`)
        .send({ ...bootstrapBody(), padding: 'x'.repeat(70_000) });
      expect(huge.status).toBe(400);
      expect(huge.body).toMatchObject({ code: 'INVALID_BODY' });
      expect(huge.body.detail).toContain('64 KB');
    });

    it('201: grant aktif, snapshot jalur cepat tertulis, event outbox tercatat', async () => {
      const response = await post('/admin/bootstrap-grants', 'root', bootstrapBody());
      expect(response.status, JSON.stringify(response.body)).toBe(201);
      const body = response.body as BootstrapGrantResponse;
      expect(body.grant).toMatchObject({
        status: 'active',
        environment: 'production',
        product: 'publication-records',
        keycloak_client_id: E2E_CLIENT,
      });
      expect(body.policy_generation).toBeGreaterThanOrEqual(1);
      const policy = await snapshot(E2E_CLIENT);
      expect(policy?.generation).toBe(body.policy_generation);
      expect(policy?.grants.map((grant) => [grant.grant_id, grant.status])).toEqual([
        [body.grant.id, 'active'],
      ]);
      const event = await owner.outboxEvent.findFirst({
        where: { aggregateId: body.grant.id, eventType: 'grant.created' },
      });
      expect(event?.publishedAt).toBeNull();
    });

    it('grant aktif kedua untuk produk dan environment yang sama: 409 CONFLICT', async () => {
      const response = await post('/admin/bootstrap-grants', 'root', bootstrapBody());
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('CONFLICT');
    });

    it('pemisahan tugas: admin tidak dapat membuat grant untuk aplikasi miliknya sendiri', async () => {
      const response = await post(
        '/admin/bootstrap-grants',
        'root',
        bootstrapBody({
          application: {
            ...bootstrapBody().application,
            slug: 'milik-root',
            owner_email: `root@${DEMO_EMAIL_DOMAIN}`,
          },
        }),
      );
      expect(response.status).toBe(403);
      expect(response.body.detail).toContain('Pemisahan tugas');
    });
  });

  describe('API-26 membaca grant', () => {
    it('anggota, Data Owner domain, dan auditor melihat daftar grant aplikasi', async () => {
      for (const person of ['pemilik.dashboard', 'data-owner.publikasi', 'auditor'] as const) {
        const response = await get(`/applications/${dashboardAppId}/grants`, person);
        expect(response.status, person).toBe(200);
        expect((response.body as { data: GrantSummary[] }).data.map((grant) => grant.id)).toEqual([
          dashboardGrantId,
        ]);
      }
    });

    it('bukan anggota tanpa peran: 404, bukan 403', async () => {
      expect((await get(`/applications/${dashboardAppId}/grants`, 'pemilik.sinta')).status).toBe(
        404,
      );
      expect((await get(`/grants/${dashboardGrantId}`, 'pemilik.sinta')).status).toBe(404);
    });

    it('detail grant untuk anggota', async () => {
      const response = await get(`/grants/${dashboardGrantId}`, 'pemilik.dashboard');
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: dashboardGrantId,
        status: 'active',
        keycloak_client_id: DASHBOARD_CLIENT,
      });
    });

    it('ID bukan UUID: 400 INVALID_PARAMETER; UUID tak dikenal: 404', async () => {
      const invalid = await get('/grants/bukan-uuid', 'root');
      expect(invalid.status).toBe(400);
      expect(invalid.body.code).toBe('INVALID_PARAMETER');
      expect((await get(`/applications/${newId()}/grants`, 'root')).status).toBe(404);
      expect((await get(`/grants/${newId()}`, 'root')).status).toBe(404);
    });
  });

  describe('API-26 aksi grant', () => {
    it('yang tidak berwenang ditolak sebelum grant berubah', async () => {
      expect((await act('suspend', dashboardGrantId, 'pemilik.dashboard')).status).toBe(403);
      expect((await act('suspend', dashboardGrantId, 'auditor')).status).toBe(403);
      expect((await act('revoke', dashboardGrantId, 'operator')).status).toBe(403);
      expect((await act('suspend', dashboardGrantId, 'pemilik.sinta')).status).toBe(404);
      const grant = await owner.accessGrant.findUniqueOrThrow({ where: { id: dashboardGrantId } });
      expect(grant.status).toBe('active');
    });

    it('operator menangguhkan: 200, generation naik, snapshot memuat status suspended', async () => {
      const before = await owner.accessGrant.findUniqueOrThrow({ where: { id: dashboardGrantId } });
      const previous = await snapshot(DASHBOARD_CLIENT);
      const response = await act('suspend', dashboardGrantId, 'operator');
      expect(response.status, JSON.stringify(response.body)).toBe(200);
      expect(response.body.grant).toMatchObject({
        status: 'suspended',
        version: before.version + 1,
      });
      const generation = response.body.policy_generation as number;
      if (previous) expect(generation).toBeGreaterThan(previous.generation);
      const policy = await snapshot(DASHBOARD_CLIENT);
      expect(policy?.generation).toBe(generation);
      expect(policy?.grants.find((grant) => grant.grant_id === dashboardGrantId)?.status).toBe(
        'suspended',
      );
    });

    it('optimistic lock, transisi tidak sah, dan alasan pendek', async () => {
      const stale = await act('resume', dashboardGrantId, 'data-owner.publikasi', {
        expected_version: 0,
      });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe('CONFLICT');
      const short = await post(`/grants/${dashboardGrantId}/resume`, 'data-owner.publikasi', {
        reason: 'pendek',
      });
      expect(short.status).toBe(400);
      expect(short.body.code).toBe('INVALID_BODY');
      const resumed = await act('resume', dashboardGrantId, 'data-owner.publikasi');
      expect(resumed.status).toBe(200);
      expect(resumed.body.grant.status).toBe('active');
      const again = await act('resume', dashboardGrantId, 'data-owner.publikasi');
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('INVALID_TRANSITION');
    });

    it('pemisahan tugas: anggota berperan boleh menangguhkan tetapi tidak memulihkan', async () => {
      const dataOwner = await owner.user.findUniqueOrThrow({
        where: { email: `data-owner.publikasi@${DEMO_EMAIL_DOMAIN}` },
      });
      await owner.appMembership.create({
        data: { applicationId: dashboardAppId, userId: dataOwner.id, appRole: 'developer' },
      });
      expect((await act('suspend', dashboardGrantId, 'data-owner.publikasi')).status).toBe(200);
      const denied = await act('resume', dashboardGrantId, 'data-owner.publikasi');
      expect(denied.status).toBe(403);
      expect(denied.body.detail).toContain('Pemisahan tugas');
      expect((await act('resume', dashboardGrantId, 'operator')).status).toBe(200);
    });

    it('admin mencabut; grant dicabut tidak dapat dipulihkan; rantai audit utuh', async () => {
      const revoked = await act('revoke', dashboardGrantId, 'root');
      expect(revoked.status).toBe(200);
      expect(revoked.body.grant.status).toBe('revoked');
      const policy = await snapshot(DASHBOARD_CLIENT);
      expect(policy?.grants.some((grant) => grant.grant_id === dashboardGrantId)).toBe(false);
      const resume = await act('resume', dashboardGrantId, 'root');
      expect(resume.status).toBe(409);
      expect(resume.body.code).toBe('INVALID_TRANSITION');
      const events = await owner.outboxEvent.count({
        where: { aggregateId: dashboardGrantId, eventType: 'grant.status_changed' },
      });
      // Seed (tidak ada transisi untuk dashboard) + suspend, resume, suspend, resume, revoke.
      expect(events).toBe(5);
      await expect(verifyAuditChain(owner)).resolves.toMatchObject({ brokenAtId: null });
    });
  });

  describe('batas laju dan penerbit kebijakan', () => {
    it('300/menit per pengguna; di atas batas 429 RATE_LIMITED dengan Retry-After', async () => {
      const limited = await createTestApp(
        testConfig({ RATE_LIMIT_PER_MINUTE: 2 }),
        testRuntime(prisma, redis, keys.getKey),
      );
      try {
        const token = await tokenFor('auditor');
        const call = () =>
          request(limited.app.getHttpServer())
            .get(`${PREFIX}/grants/${dashboardGrantId}`)
            .set('Authorization', `Bearer ${token}`);
        const first = await call();
        expect(first.status).toBe(200);
        expect(first.headers['ratelimit-limit']).toBe('2');
        expect(first.headers['ratelimit-remaining']).toBe('1');
        await call();
        const third = await call();
        expect(third.status).toBe(429);
        expect(third.body.code).toBe('RATE_LIMITED');
        expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
      } finally {
        await limited.app.close();
      }
    });

    it('heartbeat hanya menyegarkan policy:meta yang sudah ada', async () => {
      const publisher = testApp.app.get(PolicyPublisher);
      await redis.del(POLICY_META_KEY);
      await publisher.beat(new Date('2026-12-08T01:00:00Z'));
      expect(await redis.exists(POLICY_META_KEY)).toBe(0);
      expect(
        await counterValue(testApp.metrics, 'apihub_policy_heartbeat_total', {
          outcome: 'meta_missing',
        }),
      ).toBeGreaterThan(0);

      await redis.hset(POLICY_META_KEY, {
        generation: '7',
        refreshed_at: '2026-01-01T00:00:00.000Z',
        writer: 'worker',
      });
      await publisher.beat(new Date('2026-12-08T01:00:00Z'));
      expect(await redis.hgetall(POLICY_META_KEY)).toEqual({
        generation: '7',
        refreshed_at: '2026-12-08T01:00:00.000Z',
        writer: 'management-api',
      });
    });

    it('jalur cepat gagal (Redis mati): aksi tetap 200, metrik naik, outbox menjamin penerbitan', async () => {
      const deadRedis = createPolicyRedis({ url: `redis://127.0.0.1:1/${REDIS_DATABASE}` });
      const broken = await createTestApp(testConfig(), testRuntime(prisma, deadRedis, keys.getKey));
      try {
        const reason = `Uji jalur cepat gagal ${randomBytes(3).toString('hex')}.`;
        const e2eGrant = await owner.accessGrant.findFirstOrThrow({
          where: { application: { slug: 'e2e-consumer' }, status: 'active' },
        });
        const response = await request(broken.app.getHttpServer())
          .post(`${PREFIX}/grants/${e2eGrant.id}/suspend`)
          .set('Authorization', `Bearer ${await tokenFor('operator')}`)
          .send({ reason });
        expect(response.status).toBe(200);
        expect(await counterValue(broken.metrics, 'apihub_policy_fast_path_failures_total')).toBe(
          1,
        );
        const event = await owner.outboxEvent.findFirst({
          where: { aggregateId: e2eGrant.id, eventType: 'grant.status_changed' },
          orderBy: { id: 'desc' },
        });
        expect(event?.publishedAt).toBeNull();
        expect(event?.payload).toMatchObject({ to: 'suspended', client_id: E2E_CLIENT });
      } finally {
        await broken.app.close();
        deadRedis.disconnect();
      }
    });
  });

  describe('bootstrap ulang setelah pencabutan (alur E2E-02 lalu RS-03)', () => {
    it('201 untuk aplikasi yang sama: grant baru, client sama, generation naik, batas laju bawaan', async () => {
      const current = await owner.accessGrant.findFirstOrThrow({
        where: { application: { slug: 'e2e-consumer' }, status: { in: ['active', 'suspended'] } },
      });
      expect((await act('revoke', current.id, 'root')).status).toBe(200);
      const revokedSnapshot = await snapshot(E2E_CLIENT);
      expect(revokedSnapshot?.grants).toEqual([]);

      const response = await post(
        '/admin/bootstrap-grants',
        'root',
        bootstrapBody({ reason: 'Bootstrap ulang setelah pencabutan.' }),
      );
      expect(response.status, JSON.stringify(response.body)).toBe(201);
      const body = response.body as BootstrapGrantResponse;
      expect(body.grant.id).not.toBe(current.id);
      expect(body.grant).toMatchObject({ status: 'active', keycloak_client_id: E2E_CLIENT });
      expect(body.policy_generation).toBeGreaterThan(revokedSnapshot?.generation ?? 0);
      const policy = await snapshot(E2E_CLIENT);
      expect(policy?.generation).toBe(body.policy_generation);
      expect(policy?.grants.map((grant) => grant.grant_id)).toEqual([body.grant.id]);
      expect(policy?.limits).toEqual({ per_minute: 120, per_day: 50_000 });
      const clients = await owner.oAuthClient.count({ where: { keycloakClientId: E2E_CLIENT } });
      expect(clients).toBe(1);
    });
  });
});
