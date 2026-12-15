import { fileURLToPath } from 'node:url';
import { ApiProblem, PUBLICATION_ID_PATTERN } from '@apihub/contracts';
import type { GrantPolicy } from '@apihub/policy';
import { loadDescriptorDirectory, type ResourceDescriptor } from '@apihub/source-descriptor';
import {
  createEngineRegistry,
  type ListRequest,
  type ListResult,
  type ResourceEngine,
} from '@apihub/source-engine';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pseudonymizer } from '../src/adapters/pseudonym.js';
import { createPilotSources, type PilotSources } from '../src/pilot/pilot-sources.js';
import { pseudonymProvider } from '../src/pilot/pilot-runtime.js';
import {
  clientPolicy,
  createTestApp,
  createTestKeys,
  grantPolicy,
  MemoryPolicyStore,
  MemoryQuotaCounter,
  MemorySecurityEvents,
  testConfig,
  type TestApp,
  type TestKeys,
} from './support.js';

const DESCRIPTORS = fileURLToPath(new URL('../../../infra/pilot/descriptors', import.meta.url));
const STUDENTS_SCOPE = 'academic.students.read';
const STUDENT_GRANT_ID = '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d03';
const config = testConfig('http://source.test', {
  PSEUDONYM_KEY_ACADEMIC: 'uji-kunci-pseudonim-academic-0123456789abcd',
});

function descriptor(id: string): ResourceDescriptor {
  const found = loadDescriptorDirectory(DESCRIPTORS).set.resources.find(
    (item) => item.descriptor.id === id,
  );
  if (!found) throw new Error(`Deskriptor ${id} tidak ada.`);
  return found.descriptor;
}

class FakeEngine implements ResourceEngine {
  readonly requests: ListRequest[] = [];
  records: Record<string, unknown>[] = [];
  nextCursor: string | null = null;
  failure: Error | undefined;

  constructor(readonly descriptor: ResourceDescriptor) {}

  list(request: ListRequest): Promise<ListResult> {
    this.requests.push(request);
    if (this.failure) return Promise.reject(this.failure);
    return Promise.resolve({
      records: this.records,
      nextCursor: this.nextCursor,
      pageSize: request.pageSize,
      dataAsOf: '2026-12-15T03:00:00Z',
      upstreamMs: 7,
    });
  }
}

function student(id: string, organization: string): Record<string, unknown> {
  return {
    student_id: `stu_${id}`,
    name: `Mahasiswa ${id}`,
    organization_id: organization,
    intake_year: 2023,
    status: 'active',
    graduation_date: null,
    updated_at: '2026-12-01T01:00:00Z',
  };
}

function studentGrant(overrides: Partial<GrantPolicy> = {}): GrantPolicy {
  return grantPolicy({
    grant_id: STUDENT_GRANT_ID,
    product: 'pilot-academic-students',
    scopes: [STUDENTS_SCOPE],
    resources: {
      students: {
        fields: ['student_id', 'organization_id', 'intake_year', 'status'],
        constraints: [{ attribute: 'organization_id', op: 'in', value: ['TRIN'] }],
      },
    },
    ...overrides,
  });
}

const vendorItem = {
  id_publikasi: 'V000001',
  judul: 'Perawatan prediktif mesin bubut',
  jenis: 'artikel_jurnal',
  tahun: 2025,
  nama_terbitan: null,
  doi: null,
  tautan: null,
  pengindeks: ['SINTA'],
  penulis: [{ nama: 'Dosen Sintetis', nidn: '9900000019', internal: true }],
  unit: ['TRIN'],
  diubah_pada: '2026-12-01T08:00:00+07:00',
};

describe('endpoint percobaan pilot ADR-015', () => {
  let keys: TestKeys;
  let store: MemoryPolicyStore;
  let events: MemorySecurityEvents;
  let testApp: TestApp;
  let pilot: PilotSources;
  let closed = 0;
  const s4 = new FakeEngine(descriptor('students-s4'));
  const s3 = new FakeEngine(descriptor('students-s3'));
  const vendorCalls: { url: URL; headers: Readonly<Record<string, string>> }[] = [];
  let studentToken: string;
  const get = (path: string, bearer: string = studentToken) =>
    request(testApp.app.getHttpServer()).get(path).set('Authorization', `Bearer ${bearer}`);

  beforeAll(async () => {
    keys = await createTestKeys();
    store = new MemoryPolicyStore();
    events = new MemorySecurityEvents();
    const registry = createEngineRegistry(loadDescriptorDirectory(DESCRIPTORS).set, {
      descriptorIds: ['publications-s2'],
      env: { SOURCE_VENDOR_API_KEY: 'kunci-uji-vendor-0123456789' },
      pseudonyms: pseudonymProvider(config),
      fetcherFor: () => (url, headers) => {
        vendorCalls.push({ url, headers });
        return Promise.resolve({ body: { data: [vendorItem] }, elapsedMs: 3 });
      },
      observerFor: () => ({ call: () => undefined, invalidRecords: () => undefined }),
      onBackgroundError: () => undefined,
    });
    const vendor = registry.get('publications-s2');
    if (!vendor) throw new Error('Mesin publications-s2 tidak terbentuk.');
    pilot = createPilotSources([s4, s3, vendor], () => {
      closed += 1;
      return registry.close();
    });
    testApp = await createTestApp({
      config,
      keys: keys.source,
      store,
      quota: new MemoryQuotaCounter(),
      events,
      pilot,
    });
    studentToken = await keys.sign({ scope: `profile ${STUDENTS_SCOPE}` });
  });

  beforeEach(() => {
    store.setPolicy(clientPolicy({ grants: [grantPolicy(), studentGrant()] }));
    testApp.invalidate('*');
    for (const engine of [s3, s4]) {
      engine.requests.length = 0;
      engine.records = [student('a1', 'TRIN'), student('a2', 'TRIN')];
      engine.nextCursor = null;
      engine.failure = undefined;
    }
    vendorCalls.length = 0;
    events.events.length = 0;
  });

  afterAll(async () => {
    await testApp.app.close();
    expect(closed).toBe(1);
  });

  it('melayani S4 dengan batas grant, filter client, proyeksi grant, dan kursor terikat', async () => {
    s4.nextCursor = 'state-halaman-2';
    const response = await get('/api/v1/pilot/students-s4?status=active&page_size=2').expect(200);
    expect(response.body.data).toEqual([
      { student_id: 'stu_a1', organization_id: 'TRIN', intake_year: 2023, status: 'active' },
      { student_id: 'stu_a2', organization_id: 'TRIN', intake_year: 2023, status: 'active' },
    ]);
    expect(response.body.meta).toMatchObject({ page_size: 2, data_as_of: '2026-12-15T03:00:00Z' });
    expect(s4.requests[0]).toMatchObject({
      bounds: { organization_id: { values: ['TRIN'] }, status: { values: ['active'] } },
      pageSize: 2,
    });
    expect(s4.requests[0]?.cursor).toBeUndefined();

    const cursor = String(response.body.meta.next_cursor);
    expect(cursor).not.toContain('state-halaman-2');
    await get(`/api/v1/pilot/students-s4?page_size=2&cursor=${cursor}`).expect(200);
    expect(s4.requests[1]?.cursor).toBe('state-halaman-2');

    // Kursor terikat pada operasi: kursor S4 tidak berlaku di S3 walau grant-nya sama.
    const other = await get(`/api/v1/pilot/students-s3?cursor=${cursor}`).expect(400);
    expect(other.body.code).toBe('INVALID_CURSOR');
    expect(s3.requests).toHaveLength(0);
  });

  it('Constraint Guard membuang record di luar batas grant yang lolos dari mesin', async () => {
    s4.records = [student('a1', 'TRIN'), student('b1', 'TMS')];
    const response = await get('/api/v1/pilot/students-s4').expect(200);
    expect(response.body.data.map((record: { student_id: string }) => record.student_id)).toEqual([
      'stu_a1',
    ]);
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ resource: 'students' });
  });

  it('irisan kosong batas grant dan filter client tidak memanggil sumber', async () => {
    store.setPolicy(
      clientPolicy({
        grants: [
          studentGrant({
            resources: {
              students: {
                fields: ['student_id'],
                constraints: [
                  { attribute: 'organization_id', op: 'in', value: ['TRIN'] },
                  { attribute: 'intake_year', op: 'gte', value: 2020 },
                ],
              },
            },
          }),
        ],
      }),
    );
    testApp.invalidate('*');
    const response = await get('/api/v1/pilot/students-s4?intake_year_to=2019').expect(200);
    expect(response.body).toMatchObject({ data: [], meta: { next_cursor: null } });
    expect(s4.requests).toHaveLength(0);
  });

  it('menolak parameter, field, dan scope di luar hak', async () => {
    const unknown = await get('/api/v1/pilot/students-s4?organization_id=TMS').expect(400);
    expect(unknown.body.code).toBe('UNKNOWN_PARAMETER');
    const size = await get('/api/v1/pilot/students-s4?page_size=101').expect(400);
    expect(size.body.code).toBe('INVALID_PARAMETER');
    const field = await get('/api/v1/pilot/students-s4?fields=name').expect(403);
    expect(field.body.code).toBe('FIELD_NOT_ENTITLED');

    const publicationToken = await keys.sign();
    const scope = await get('/api/v1/pilot/students-s4', publicationToken).expect(403);
    expect(scope.body.code).toBe('INSUFFICIENT_SCOPE');
    expect(scope.headers['www-authenticate']).toContain(`scope="${STUDENTS_SCOPE}"`);

    store.setPolicy(clientPolicy());
    testApp.invalidate('*');
    const grant = await get('/api/v1/pilot/students-s4').expect(403);
    expect(grant.body.code).toBe('NO_ACTIVE_GRANT');
    expect(s4.requests).toHaveLength(0);
  });

  it('deskriptor yang tidak dilayani dijawab 404 sebelum token diperiksa', async () => {
    for (const id of ['students-s5', 'tidak-ada', '__proto__']) {
      const response = await request(testApp.app.getHttpServer())
        .get(`/api/v1/pilot/${id}`)
        .expect(404);
      expect(response.body.code).toBe('NOT_FOUND');
    }
  });

  it('galat hulu mesin diteruskan sebagai Problem Details katalog', async () => {
    s4.failure = new ApiProblem('UPSTREAM_TIMEOUT');
    const response = await get('/api/v1/pilot/students-s4').expect(504);
    expect(response.body.code).toBe('UPSTREAM_TIMEOUT');
  });

  it('S2 memakai grant API-01, pseudonim domain yang sama, dan kunci API dari env', async () => {
    const response = await get('/api/v1/pilot/publications-s2', await keys.sign()).expect(200);
    const expectedId = new Pseudonymizer('pub_', config.PSEUDONYM_KEY_PUBLICATION).pseudonym(
      'V000001',
    );
    expect(response.body.data).toEqual([
      {
        publication_id: expectedId,
        title: 'Perawatan prediktif mesin bubut',
        publication_year: 2025,
        organization_ids: ['TRIN'],
        updated_at: '2026-12-01T01:00:00Z',
      },
    ]);
    expect(expectedId).toMatch(PUBLICATION_ID_PATTERN);
    const [call] = vendorCalls;
    expect(call?.url.searchParams.get('unit')).toBe('TRIN');
    expect(call?.headers['X-Api-Key']).toBe('kunci-uji-vendor-0123456789');
  });
});

describe('tanpa SOURCE_DESCRIPTORS_DIR', () => {
  it('rute pilot tidak terdaftar', async () => {
    const keys = await createTestKeys();
    const testApp = await createTestApp({
      config: testConfig('http://source.test'),
      keys: keys.source,
      store: new MemoryPolicyStore(),
      quota: new MemoryQuotaCounter(),
      events: new MemorySecurityEvents(),
    });
    try {
      const response = await request(testApp.app.getHttpServer())
        .get('/api/v1/pilot/students-s4')
        .set('Authorization', `Bearer ${await keys.sign()}`)
        .expect(404);
      expect(response.body.code).toBe('NOT_FOUND');
    } finally {
      await testApp.app.close();
    }
  });
});
