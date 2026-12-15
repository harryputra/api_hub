import { mkdtempSync, rmSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiProblem, PILOT_ENDPOINTS } from '@apihub/contracts';
import { createLogger } from '@apihub/observability';
import { loadDescriptorDirectory } from '@apihub/source-descriptor';
import { afterAll, describe, expect, it } from 'vitest';
import { Pseudonymizer } from '../src/adapters/pseudonym.js';
import {
  ResilientSourceClient,
  SourceCallError,
  type SourceObserver,
} from '../src/adapters/resilient-source.js';
import { dataServiceConfigSchema } from '../src/config.js';
import { createDataServiceMetrics, engineObserver } from '../src/metrics.js';
import {
  loadPilotSources,
  pseudonymProvider,
  resilientFetcher,
} from '../src/pilot/pilot-runtime.js';
import { createPilotSources } from '../src/pilot/pilot-sources.js';
import { testConfig } from './support.js';

const DESCRIPTORS = fileURLToPath(new URL('../../../infra/pilot/descriptors', import.meta.url));
const ACADEMIC_KEY = 'uji-kunci-pseudonim-academic-0123456789abcd';
const config = testConfig('http://source.test', { PSEUDONYM_KEY_ACADEMIC: ACADEMIC_KEY });
const logger = createLogger({ service: 'data-service', version: 'test', level: 'silent' });
const ENV = {
  SOURCE_SIAKAD_TABLE_USER: 'apihub_tabel',
  SOURCE_SIAKAD_TABLE_PASSWORD: 'rahasia-uji',
  SOURCE_SIAKAD_VIEW_USER: 'apihub_view',
  SOURCE_SIAKAD_VIEW_PASSWORD: 'rahasia-uji',
  SOURCE_SIMPEG_VIEW_USER: 'apihub_view',
  SOURCE_SIMPEG_VIEW_PASSWORD: 'rahasia-uji',
  SOURCE_VENDOR_API_KEY: 'kunci-uji-vendor-0123456789',
};
const temporary: string[] = [];

afterAll(() => {
  for (const dir of temporary) rmSync(dir, { recursive: true, force: true });
});

function load(overrides: { directory?: string; env?: Record<string, string> } = {}) {
  return loadPilotSources({
    directory: overrides.directory ?? DESCRIPTORS,
    config,
    metrics: createDataServiceMetrics(),
    logger,
    env: overrides.env ?? ENV,
  });
}

describe('loadPilotSources', () => {
  it('merakit semua endpoint PILOT_ENDPOINTS tanpa membuka koneksi', async () => {
    const sources = load();
    expect(sources.endpoints.map(({ definition }) => definition.path)).toEqual(
      PILOT_ENDPOINTS.map(({ descriptorId }) => `/api/v1/pilot/${descriptorId}`),
    );
    const publications = sources.get('publications-s2');
    expect(publications?.definition).toMatchObject({
      operationId: 'pilot.publications-s2',
      product: 'publication-records',
      resource: 'publications',
      requiredScopes: ['publication.records.read'],
      defaultPageSize: 20,
      maxPageSize: 100,
    });
    // Resource katalog: dasar proyeksi = field katalog, bukan field deskriptor.
    expect(publications?.outputFields).toContain('publication_id');
    expect(sources.get('students-s4')?.outputFields).toEqual([
      'student_id',
      'name',
      'organization_id',
      'intake_year',
      'status',
      'graduation_date',
      'updated_at',
    ]);
    expect(sources.get('students-s4')?.parameters.map(({ param }) => param)).toEqual([
      'status',
      'intake_year',
      'intake_year_from',
      'intake_year_to',
      'updated_since',
    ]);
    expect(sources.get('students-s5')).toBeUndefined();
    await sources.close();
  });

  it('mesin untuk deskriptor di luar PILOT_ENDPOINTS ditolak', () => {
    const replica = loadDescriptorDirectory(DESCRIPTORS).set.resources.find(
      ({ descriptor }) => descriptor.id === 'students-s5',
    );
    if (!replica) throw new Error('Deskriptor students-s5 tidak ada.');
    const engine = { descriptor: replica.descriptor, list: () => Promise.reject(new Error('x')) };
    expect(() => createPilotSources([engine], () => Promise.resolve())).toThrow(
      /students-s5 tidak terdaftar/,
    );
  });

  it('gagal start bila env kredensial atau kunci pseudonim kurang', () => {
    const { SOURCE_VENDOR_API_KEY: _omitted, ...withoutVendor } = ENV;
    expect(() => load({ env: withoutVendor })).toThrow(/SOURCE_VENDOR_API_KEY/);
    expect(() =>
      loadPilotSources({
        directory: DESCRIPTORS,
        config: testConfig('http://source.test'),
        metrics: createDataServiceMetrics(),
        logger,
        env: ENV,
      }),
    ).toThrow(/academic/);
  });

  it('gagal start bila deskriptor tidak sah atau direktori tidak ada', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apihub-descriptor-'));
    temporary.push(dir);
    cpSync(DESCRIPTORS, dir, { recursive: true });
    mkdirSync(join(dir, 'resources'), { recursive: true });
    writeFileSync(join(dir, 'resources', 'rusak.yaml'), 'version: 1\nid: Rusak\n');
    expect(() => load({ directory: dir })).toThrow(
      /Deskriptor sumber tidak sah:\n- resources\/rusak\.yaml/,
    );
    expect(() => load({ directory: join(dir, 'tidak-ada') })).toThrow(
      /Deskriptor sumber tidak sah/,
    );
  });
});

describe('komponen runtime pilot', () => {
  it('pseudonim domain sama dengan API-01; domain tanpa kunci tidak tersedia', () => {
    const provider = pseudonymProvider(config);
    expect(provider('employee', 'lec')?.('9900000019')).toBe(
      new Pseudonymizer('lec_', config.PSEUDONYM_KEY_EMPLOYEE).pseudonym('9900000019'),
    );
    expect(provider('academic', 'stu')?.('2301001')).toBe(
      new Pseudonymizer('stu_', ACADEMIC_KEY).pseudonym('2301001'),
    );
    expect(pseudonymProvider(testConfig('http://source.test'))('academic', 'stu')).toBeUndefined();
    expect(provider('finance', 'fin')).toBeUndefined();
  });

  it('galat klien sumber dipetakan ke katalog galat; galat lain diteruskan', async () => {
    const observer: SourceObserver = { call: () => undefined, circuit: () => undefined };
    const client = new ResilientSourceClient(observer);
    const failing = (error: Error) => {
      client.getJson = () => Promise.reject(error);
      return resilientFetcher(client)(new URL('http://vendor.test/x'), {}, Date.now() + 1000);
    };
    await expect(failing(new SourceCallError('timeout'))).rejects.toMatchObject({
      code: 'UPSTREAM_TIMEOUT',
    });
    await expect(failing(new SourceCallError('circuit_open'))).rejects.toBeInstanceOf(ApiProblem);
    const other = new Error('lain');
    await expect(failing(other)).rejects.toBe(other);
    client.getJson = () => Promise.resolve({ body: { data: [] }, elapsedMs: 4 });
    await expect(
      resilientFetcher(client)(new URL('http://vendor.test/x'), {}, Date.now() + 1000),
    ).resolves.toEqual({ body: { data: [] }, elapsedMs: 4 });
    client.shutdown();
  });

  it('pengamat mesin menulis metrik hulu dan record tidak valid berlabel deskriptor', async () => {
    const metrics = createDataServiceMetrics();
    const observer = engineObserver(metrics, 'pilot:students-s4');
    observer.call('timeout', 2_000);
    observer.invalidRecords(3);
    const text = await metrics.registry.metrics();
    expect(text).toContain(
      'apihub_upstream_request_duration_seconds_count{service="data-service",adapter="pilot:students-s4",outcome="timeout"} 1',
    );
    expect(text).toContain(
      'apihub_source_invalid_records_total{adapter="pilot:students-s4",service="data-service"} 3',
    );
  });

  it('kunci pseudonim Akademik wajib berbeda dari kunci lain', () => {
    const base = {
      SERVICE_ENVIRONMENT: 'production',
      REDIS_URL: 'redis://127.0.0.1:6379',
      TOKEN_ISSUER: 'http://keycloak.test/realms/x',
      JWKS_URL: 'http://keycloak.test/certs',
      PUBLICATION_SOURCE_URL: 'http://source.test',
      PSEUDONYM_KEY_PUBLICATION: config.PSEUDONYM_KEY_PUBLICATION,
      PSEUDONYM_KEY_EMPLOYEE: config.PSEUDONYM_KEY_EMPLOYEE,
      CURSOR_HMAC_KEY: config.CURSOR_HMAC_KEY,
    };
    expect(dataServiceConfigSchema.safeParse(base).success).toBe(true);
    expect(
      dataServiceConfigSchema.safeParse({ ...base, PSEUDONYM_KEY_ACADEMIC: ACADEMIC_KEY }).success,
    ).toBe(true);
    expect(
      dataServiceConfigSchema.safeParse({
        ...base,
        PSEUDONYM_KEY_ACADEMIC: config.PSEUDONYM_KEY_EMPLOYEE,
      }).success,
    ).toBe(false);
  });
});
