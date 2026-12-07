import {
  createPolicyRedis,
  createPrismaClient,
  seedDemo,
  seedEssential,
  transitionGrant,
  type PolicyRedis,
  type PrismaClient,
} from '@apihub/db';
import {
  createTestDatabase,
  integrationEnabled,
  REDIS_URL,
  type TestDatabase,
} from '@apihub/db/testing';
import { parseClientPolicy, POLICY_META_KEY, policyKey } from '@apihub/policy';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OutboxRelay } from '../src/outbox/outbox-relay.js';
import { PolicySync } from '../src/policy/policy-sync.js';
import {
  createTestApp,
  metricValue,
  redisUrlWithDatabase,
  testConfig,
  testRuntime,
  waitFor,
  type TestApp,
} from './support.js';

/** Basis data Redis khusus berkas ini; paket lain memakai indeks berbeda. */
const REDIS_DATABASE = 13;
const DASHBOARD_CLIENT = 'dashboard-kinerja-dosen-sandbox';
const SINTA_CLIENT = 'sinta-sync-sandbox';

describe.runIf(integrationEnabled)('Worker (integrasi PostgreSQL + Valkey)', () => {
  let db: TestDatabase;
  let owner: PrismaClient;
  let prisma: PrismaClient;
  let redis: PolicyRedis;
  let testApp: TestApp;
  let adminId: string;

  async function generationOf(clientId: string): Promise<number> {
    const client = await owner.oAuthClient.findFirstOrThrow({
      where: { keycloakClientId: clientId },
    });
    return Number(client.policyGeneration);
  }

  async function snapshotGeneration(clientId: string): Promise<number | null> {
    const raw = await redis.get(policyKey(clientId));
    return raw ? (parseClientPolicy(raw)?.generation ?? null) : null;
  }

  beforeAll(async () => {
    db = await createTestDatabase();
    owner = createPrismaClient({ connectionString: db.urlFor('apihub_owner') });
    adminId = (await seedEssential(owner, { adminEmail: 'root@demo.apihub.invalid' })).adminUserId;
    await seedDemo(owner);
    prisma = createPrismaClient({
      connectionString: db.urlFor('apihub_worker'),
      applicationName: 'worker-test',
    });
    redis = createPolicyRedis({ url: redisUrlWithDatabase(REDIS_URL ?? '', REDIS_DATABASE) });
    await redis.flushdb();
    testApp = await createTestApp(testConfig(), testRuntime(prisma, redis), false);
  });

  afterAll(async () => {
    await testApp?.app.close();
    await redis?.quit();
    await prisma?.$disconnect();
    await owner?.$disconnect();
    await db?.drop();
  });

  it('policy:meta hilang: sinkron penuh menulis semua snapshot lalu meta (writer worker)', async () => {
    const sync = testApp.app.get(PolicySync);
    const result = await sync.ensureMeta();
    expect(result).toMatchObject({
      status: 'completed',
      clients: 2,
      written: 2,
      failedClientIds: [],
    });
    expect(await snapshotGeneration(DASHBOARD_CLIENT)).toBe(await generationOf(DASHBOARD_CLIENT));
    expect(await snapshotGeneration(SINTA_CLIENT)).toBe(await generationOf(SINTA_CLIENT));
    const meta = await redis.hgetall(POLICY_META_KEY);
    expect(meta['writer']).toBe('worker');
    expect(Number.isNaN(Date.parse(meta['refreshed_at'] ?? ''))).toBe(false);
    expect(await sync.ensureMeta()).toBeNull();
    expect(
      await metricValue(testApp.metrics, 'apihub_policy_full_sync_total', { outcome: 'completed' }),
    ).toBe(1);
  });

  it('heartbeat menyegarkan meta yang ada', async () => {
    await testApp.app.get(PolicySync).beat(new Date('2026-12-08T02:00:00Z'));
    expect(await redis.hget(POLICY_META_KEY, 'refreshed_at')).toBe('2026-12-08T02:00:00.000Z');
    expect(
      await metricValue(testApp.metrics, 'apihub_policy_heartbeat_total', { outcome: 'refreshed' }),
    ).toBe(1);
  });

  it('outbox relay menerbitkan event seed, menandai terbit, dan gauge tertunda menjadi 0', async () => {
    const pending = await owner.outboxEvent.count({ where: { publishedAt: null } });
    expect(pending).toBe(3);
    await testApp.app.get(OutboxRelay).drain();
    expect(await owner.outboxEvent.count({ where: { publishedAt: null } })).toBe(0);
    expect(
      await metricValue(testApp.metrics, 'apihub_outbox_processed_total', { outcome: 'published' }),
    ).toBe(3);
    expect(await metricValue(testApp.metrics, 'apihub_outbox_oldest_pending_seconds')).toBe(0);
  });

  it('jalur terjamin: perubahan grant tanpa jalur cepat sampai ke Redis lewat outbox', async () => {
    const grant = await owner.accessGrant.findFirstOrThrow({
      where: { application: { slug: 'sinta-sync' } },
    });
    await transitionGrant(owner, {
      grantId: grant.id,
      action: 'resume',
      reason: 'Uji jalur terjamin Worker.',
      actor: { userId: adminId },
    });
    const expected = await generationOf(SINTA_CLIENT);
    expect(await snapshotGeneration(SINTA_CLIENT)).toBeLessThan(expected);
    const relayed = await testApp.app.get(OutboxRelay).relayBatch();
    expect(relayed.map((event) => [event.eventType, event.outcome])).toEqual([
      ['grant.status_changed', 'published'],
    ]);
    expect(await snapshotGeneration(SINTA_CLIENT)).toBe(expected);
  });

  it('event tak dikenal langsung mati; event tanpa client_id terbit tanpa menulis apa pun', async () => {
    const grant = await owner.accessGrant.findFirstOrThrow({
      where: { application: { slug: 'sinta-sync' } },
    });
    await owner.outboxEvent.create({
      data: {
        aggregateType: 'grant',
        aggregateId: grant.id,
        eventType: 'grant.renamed',
        payload: { client_id: SINTA_CLIENT },
      },
    });
    await owner.outboxEvent.create({
      data: {
        aggregateType: 'grant',
        aggregateId: grant.id,
        eventType: 'grant.created',
        payload: { client_id: null },
      },
    });
    const relayed = await testApp.app.get(OutboxRelay).relayBatch();
    expect(relayed.map((event) => [event.eventType, event.outcome])).toEqual([
      ['grant.renamed', 'dead'],
      ['grant.created', 'published'],
    ]);
    const dead = await owner.outboxEvent.findFirstOrThrow({
      where: { eventType: 'grant.renamed' },
    });
    expect(dead.deadAt).not.toBeNull();
    expect(dead.lastError).toContain('Tipe event tidak dikenal');
    expect(
      await metricValue(testApp.metrics, 'apihub_outbox_dead_total', { event_type: 'unknown' }),
    ).toBe(1);
  });

  it('Redis gagal: event dijadwalkan ulang dengan backoff, lalu mati setelah batas percobaan', async () => {
    const deadRedis = createPolicyRedis({ url: `redis://127.0.0.1:1/${REDIS_DATABASE}` });
    const broken = await createTestApp(
      testConfig({ OUTBOX_MAX_ATTEMPTS: 2 }),
      testRuntime(prisma, deadRedis),
      false,
    );
    try {
      const grant = await owner.accessGrant.findFirstOrThrow({
        where: { application: { slug: 'sinta-sync' } },
      });
      await transitionGrant(owner, {
        grantId: grant.id,
        action: 'suspend',
        reason: 'Uji kegagalan Redis di Worker.',
        actor: { userId: adminId },
      });
      const relay = broken.app.get(OutboxRelay);
      const first = await relay.relayBatch();
      expect(first.map((event) => event.outcome)).toEqual(['retry']);
      const retried = await owner.outboxEvent.findFirstOrThrow({ where: { id: first[0]?.id } });
      expect(retried.attempts).toBe(1);
      expect(retried.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
      expect(retried.lastError).not.toBeNull();

      await owner.outboxEvent.update({
        where: { id: retried.id },
        data: { nextAttemptAt: new Date() },
      });
      const second = await relay.relayBatch();
      expect(second.map((event) => event.outcome)).toEqual(['dead']);
      expect(
        (await owner.outboxEvent.findFirstOrThrow({ where: { id: retried.id } })).deadAt,
      ).not.toBeNull();
      expect(
        await metricValue(broken.metrics, 'apihub_outbox_dead_total', {
          event_type: 'grant.status_changed',
        }),
      ).toBe(1);

      const health = await request(broken.app.getHttpServer()).get('/api/health');
      expect(health.status).toBe(503);
      expect(health.body).toEqual({ status: 'unavailable' });
    } finally {
      await broken.app.close();
      deadRedis.disconnect();
    }
  });

  it('GET /api/health 200 bila PostgreSQL dan Redis siap; rute lain 404 Problem Details', async () => {
    const health = await request(testApp.app.getHttpServer()).get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok' });
    const missing = await request(testApp.app.getHttpServer()).get('/tidak-ada');
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('penjadwal: job berjalan sendiri, Redis kosong dipulihkan, berhenti bersih', async () => {
    await redis.flushdb();
    const scheduled = await createTestApp(
      testConfig({ OUTBOX_POLL_INTERVAL_MS: 100, META_CHECK_INTERVAL_MS: 1_000 }),
      testRuntime(prisma, redis),
      true,
    );
    try {
      await waitFor(async () => (await redis.exists(POLICY_META_KEY)) === 1, 10_000);
      expect(await redis.exists(policyKey(DASHBOARD_CLIENT))).toBe(1);
      const grant = await owner.accessGrant.findFirstOrThrow({
        where: { application: { slug: 'sinta-sync' } },
      });
      await transitionGrant(owner, {
        grantId: grant.id,
        action: 'resume',
        reason: 'Uji penjadwal outbox Worker.',
        actor: { userId: adminId },
      });
      const expected = await generationOf(SINTA_CLIENT);
      await waitFor(async () => (await snapshotGeneration(SINTA_CLIENT)) === expected, 10_000);
    } finally {
      await scheduled.app.close();
    }
  });
});
