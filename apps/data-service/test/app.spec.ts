import { PUBLICATION_ID_PATTERN } from '@apihub/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CLIENT_ID,
  clientPolicy,
  createTestApp,
  createTestKeys,
  grantPolicy,
  MemoryPolicyStore,
  MemoryQuotaCounter,
  MemorySecurityEvents,
  pagedHandler,
  sourceRecord,
  startStubSource,
  testConfig,
  type StubSource,
  type TestApp,
  type TestKeys,
} from './support.js';

const RECORDS = [
  sourceRecord({ id: 'P000001', units: ['TRIN'], year: 2024 }),
  sourceRecord({ id: 'P000002', units: ['TMS'], year: 2025 }),
  sourceRecord({ id: 'P000003', units: ['TMS', 'TRIN'], year: 2025 }),
  sourceRecord({ id: 'P000004', units: ['TRIN'], year: 2026 }),
  sourceRecord({ id: 'P000005', units: ['TRIN'], year: 2026 }),
];
const PATH = '/api/v1/publications';

describe('Data Service HTTP (E2E-01, NT-02, NT-04, NT-07 di tingkat layanan)', () => {
  let keys: TestKeys;
  let source: StubSource;
  let store: MemoryPolicyStore;
  let quota: MemoryQuotaCounter;
  let events: MemorySecurityEvents;
  let ready = true;
  let testApp: TestApp;
  let token: string;
  const http = () => request(testApp.app.getHttpServer());
  const get = (path: string, bearer: string = token) =>
    http().get(path).set('Authorization', `Bearer ${bearer}`);

  beforeAll(async () => {
    keys = await createTestKeys();
    source = await startStubSource(pagedHandler(RECORDS));
    store = new MemoryPolicyStore();
    quota = new MemoryQuotaCounter();
    events = new MemorySecurityEvents();
    testApp = await createTestApp({
      config: testConfig(source.url),
      keys: keys.source,
      store,
      quota,
      events,
      readiness: [{ name: 'redis', check: () => Promise.resolve(ready) }],
    });
    token = await keys.sign();
  });

  beforeEach(() => {
    store.failing = false;
    quota.failing = false;
    quota.counts.clear();
    store.denylist.clear();
    store.meta = { refreshed_at: new Date().toISOString() };
    store.setPolicy(clientPolicy());
    testApp.invalidate('*');
    source.handler = pagedHandler(RECORDS);
    source.requests.length = 0;
    events.events.length = 0;
    ready = true;
  });

  afterAll(async () => {
    await testApp.app.close();
    await source.close();
  });

  function expectProblem(response: request.Response, status: number, code: string): void {
    expect(response.status).toBe(status);
    expect(response.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(response.body).toMatchObject({
      status,
      code,
      type: expect.stringMatching(/^https:\/\/api\.test\/problems\//),
    });
    expect(response.body.request_id).toBe(response.headers['x-request-id']);
  }

  it('E2E-01: 200 dengan amplop standar, header, dan hanya field yang di-entitle', async () => {
    const response = await get(`${PATH}?page_size=2`)
      .set('X-Request-ID', 'req-e2e01-abcdef')
      .expect(200);
    expect(response.headers['x-request-id']).toBe('req-e2e01-abcdef');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['ratelimit-limit']).toBe('60');
    expect(response.headers['ratelimit-remaining']).toBe('59');
    expect(response.headers['ratelimit-reset']).toMatch(/^\d+$/);
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(response.headers['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    );
    expect(response.body.request_id).toBe('req-e2e01-abcdef');
    expect(response.body.meta).toMatchObject({ page_size: 2, data_as_of: '2026-12-07T03:00:00Z' });
    expect(response.body.meta.next_cursor).toEqual(expect.any(String));
    for (const record of response.body.data) {
      expect(Object.keys(record).sort()).toEqual([
        'organization_ids',
        'publication_id',
        'publication_year',
        'title',
        'updated_at',
      ]);
      expect(record.publication_id).toMatch(PUBLICATION_ID_PATTERN);
      expect(record.organization_ids).toContain('TRIN');
    }
    expect(source.requests[0]?.searchParams.get('units')).toBe('TRIN');
  });

  it('kursor melanjutkan halaman tanpa duplikat sampai next_cursor null', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const query: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const response = await get(`${PATH}?page_size=2${query}`).expect(200);
      seen.push(
        ...response.body.data.map((record: { publication_id: string }) => record.publication_id),
      );
      cursor = response.body.meta.next_cursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull();
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
  });

  it('kursor yang diubah atau milik client lain ditolak 400 INVALID_CURSOR', async () => {
    const first = await get(`${PATH}?page_size=1`).expect(200);
    const cursor: string = first.body.meta.next_cursor;
    const tampered = `${cursor.slice(0, -2)}${cursor.endsWith('AA') ? 'BB' : 'AA'}`;
    expectProblem(await get(`${PATH}?cursor=${tampered}`), 400, 'INVALID_CURSOR');
    store.setPolicy(clientPolicy({ client_id: 'client-lain' }));
    const other = await keys.sign({ azp: 'client-lain' });
    expectProblem(await get(`${PATH}?cursor=${cursor}`, other), 400, 'INVALID_CURSOR');
  });

  it('filter client diiris dengan batas grant: TMS pada grant TRIN = 200 kosong tanpa memanggil sumber', async () => {
    const response = await get(`${PATH}?organization_id=TMS`).expect(200);
    expect(response.body.data).toEqual([]);
    expect(response.body.meta.next_cursor).toBeNull();
    expect(source.requests).toHaveLength(0);
  });

  it('Constraint Guard membuang record di luar batas yang dikirim sumber dan mencatat event', async () => {
    source.handler = (_url, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ items: RECORDS.slice(0, 3), next_after: null }));
    };
    const response = await get(PATH).expect(200);
    expect(response.body.data).toHaveLength(2);
    expect(events.events).toEqual([
      expect.objectContaining({ type: 'row_limit_violation', dropped: 1, client_id: CLIENT_ID }),
    ]);
  });

  it('NT-04: fields di luar entitlement 403 FIELD_NOT_ENTITLED; fields sah memproyeksikan', async () => {
    expectProblem(await get(`${PATH}?fields=title,authors`), 403, 'FIELD_NOT_ENTITLED');
    const response = await get(`${PATH}?fields=title`).expect(200);
    expect(Object.keys(response.body.data[0])).toEqual(['title']);
  });

  it.each([
    ['tanpa header Authorization', undefined],
    ['token rusak', 'bukan-token'],
  ])('NT-01: %s menjadi 401 INVALID_TOKEN dengan WWW-Authenticate', async (_name, bearer) => {
    const call = http().get(PATH);
    const response = bearer ? await call.set('Authorization', `Bearer ${bearer}`) : await call;
    expectProblem(response, 401, 'INVALID_TOKEN');
    expect(response.headers['www-authenticate']).toMatch(/^Bearer/);
  });

  it('NT-01: umur token >900 detik ditolak', async () => {
    expectProblem(
      await get(PATH, await keys.sign({}, { lifetimeSeconds: 1_200 })),
      401,
      'INVALID_TOKEN',
    );
  });

  it('NT-02: scope token kurang menjadi 403 INSUFFICIENT_SCOPE', async () => {
    const response = await get(PATH, await keys.sign({ scope: 'profile' }));
    expectProblem(response, 403, 'INSUFFICIENT_SCOPE');
    expect(response.body.detail).toContain('publication.records.read');
  });

  it('NT-02: scope token diperiksa sebelum kebijakan, seperti gateway', async () => {
    const response = await get(
      PATH,
      await keys.sign({ azp: 'e2e-noscope-production', scope: 'profile' }),
    );
    expectProblem(response, 403, 'INSUFFICIENT_SCOPE');
    expect(response.headers['www-authenticate']).toContain('insufficient_scope');
  });

  it('NT-02: tanpa grant (tanpa snapshot) menjadi 403 NO_ACTIVE_GRANT', async () => {
    expectProblem(
      await get(PATH, await keys.sign({ azp: 'e2e-nogrant-production' })),
      403,
      'NO_ACTIVE_GRANT',
    );
  });

  it('NT-02: grant suspended menjadi 403 GRANT_INACTIVE', async () => {
    store.setPolicy(
      clientPolicy({ generation: 2, grants: [grantPolicy({ status: 'suspended' })] }),
    );
    testApp.invalidate(CLIENT_ID);
    expectProblem(await get(PATH), 403, 'GRANT_INACTIVE');
  });

  it('NT-02: client disabled atau masuk daftar tolak darurat menjadi 403 CLIENT_DISABLED', async () => {
    store.setPolicy(clientPolicy({ generation: 2, client_status: 'disabled' }));
    testApp.invalidate(CLIENT_ID);
    expectProblem(await get(PATH), 403, 'CLIENT_DISABLED');
    store.setPolicy(clientPolicy({ generation: 3 }));
    store.denylist.add(CLIENT_ID);
    testApp.invalidate(CLIENT_ID);
    expectProblem(await get(PATH), 403, 'CLIENT_DISABLED');
  });

  it('E2E-02 di tingkat layanan: pencabutan berlaku seketika setelah pesan invalidasi', async () => {
    await get(PATH).expect(200);
    store.setPolicy(clientPolicy({ generation: 2, grants: [] }));
    testApp.invalidate(CLIENT_ID);
    expectProblem(await get(PATH), 403, 'NO_ACTIVE_GRANT');
  });

  it('NT-02: grant tanpa scope endpoint menjadi 403 INSUFFICIENT_SCOPE', async () => {
    store.setPolicy(
      clientPolicy({
        generation: 2,
        grants: [grantPolicy({ scopes: ['publication.metrics.read'] })],
      }),
    );
    testApp.invalidate(CLIENT_ID);
    const response = await get(PATH);
    expectProblem(response, 403, 'INSUFFICIENT_SCOPE');
    expect(response.body.detail).toContain('Grant');
  });

  it('grant kedaluwarsa menjadi 403 GRANT_INACTIVE; environment lain menjadi 403 ENVIRONMENT_MISMATCH', async () => {
    store.setPolicy(
      clientPolicy({
        generation: 2,
        grants: [grantPolicy({ valid_until: '2026-01-02T00:00:00Z' })],
      }),
    );
    testApp.invalidate(CLIENT_ID);
    expectProblem(await get(PATH), 403, 'GRANT_INACTIVE');
    store.setPolicy(clientPolicy({ generation: 3, environment: 'sandbox' }));
    testApp.invalidate(CLIENT_ID);
    expectProblem(await get(PATH), 403, 'ENVIRONMENT_MISMATCH');
  });

  it('filter tahun, jenis, dan updated_since diteruskan ke sumber dalam bentuk kueri sumber', async () => {
    await get(
      `${PATH}?year_from=2025&year_to=2026&type=book_chapter&updated_since=2026-01-01T00:00:00Z`,
    ).expect(200);
    expect(Object.fromEntries(source.requests[0]?.searchParams ?? [])).toEqual({
      units: 'TRIN',
      year_min: '2025',
      year_max: '2026',
      type: 'BOOK_CHAPTER',
      updated_since: '2026-01-01T00:00:00.000Z',
      limit: '20',
    });
  });

  it('traceparent sah diteruskan ke sumber; yang tidak sah dibuang', async () => {
    const traceparent = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01';
    await get(PATH).set('traceparent', traceparent).expect(200);
    await get(PATH).set('traceparent', 'sampah').expect(200);
    expect(source.requests).toHaveLength(2);
  });

  it.each([
    ['parameter tak dikenal', `${PATH}?bogus=1`, 'UNKNOWN_PARAMETER'],
    ['__proto__ sebagai parameter', `${PATH}?__proto__=1`, 'UNKNOWN_PARAMETER'],
    ['page_size >100', `${PATH}?page_size=101`, 'INVALID_PARAMETER'],
    ['year_from > year_to', `${PATH}?year_from=2026&year_to=2020`, 'INVALID_PARAMETER'],
    ['string terlalu panjang', `${PATH}?cursor=${'a'.repeat(600)}.b`, 'INVALID_PARAMETER'],
    ['parameter berulang', `${PATH}?type=book&type=patent`, 'INVALID_PARAMETER'],
  ])('NT-07: %s menjadi 400', async (_name, path, code) => {
    const response = await get(path);
    expectProblem(response, 400, code);
    expect(JSON.stringify(response.body)).not.toContain('aaaaaaaaaa');
  });

  it('meta basi menjadi 503 POLICY_UNAVAILABLE dengan Retry-After', async () => {
    store.meta = { refreshed_at: new Date(Date.now() - 16 * 60_000).toISOString() };
    testApp.invalidate('*');
    const response = await get(PATH);
    expectProblem(response, 503, 'POLICY_UNAVAILABLE');
    expect(response.headers['retry-after']).toBe('5');
  });

  it('kuota per menit habis menjadi 429 RATE_LIMITED; penghitung gagal menjadi 503', async () => {
    store.setPolicy(clientPolicy({ generation: 2, limits: { per_minute: 1, per_day: 100 } }));
    testApp.invalidate(CLIENT_ID);
    await get(PATH).expect(200);
    const limited = await get(PATH);
    expectProblem(limited, 429, 'RATE_LIMITED');
    expect(limited.headers['retry-after']).toMatch(/^\d+$/);
    quota.failing = true;
    expectProblem(await get(PATH), 503, 'POLICY_UNAVAILABLE');
  });

  it('sumber 500 menjadi 502 UPSTREAM_ERROR', async () => {
    source.handler = (_url, res) => {
      res.writeHead(500);
      res.end();
    };
    expectProblem(await get(PATH), 502, 'UPSTREAM_ERROR');
  });

  it('rute tak dikenal menjadi 404 Problem Details', async () => {
    expectProblem(await get('/api/v1/tidak-ada'), 404, 'NOT_FOUND');
  });

  it('/api/health tanpa token: 200 bila siap, 503 tanpa rincian bila tidak', async () => {
    expect((await http().get('/api/health').expect(200)).body).toEqual({ status: 'ok' });
    ready = false;
    expect((await http().get('/api/health').expect(503)).body).toEqual({ status: 'unavailable' });
  });

  it('metrik HTTP mencatat kode galat katalog', async () => {
    await get(`${PATH}?bogus=1`);
    const text = await testApp.metrics.registry.metrics();
    expect(text).toContain('code="UNKNOWN_PARAMETER"');
    expect(text).not.toContain(CLIENT_ID);
  });
});
