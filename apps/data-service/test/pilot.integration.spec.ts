import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PUBLICATION_ID_PATTERN } from '@apihub/contracts';
import { createLogger } from '@apihub/observability';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDataServiceMetrics } from '../src/metrics.js';
import { loadPilotSources } from '../src/pilot/pilot-runtime.js';
import type { PilotSources } from '../src/pilot/pilot-sources.js';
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
} from './support.js';

/**
 * Pilot ADR-015 tahap A2 ujung ke ujung di dalam proses: Data Service (token, kebijakan, kuota di
 * memori) memanggil mesin S2–S4 terhadap stack `apihub-pilot` yang hidup. Opt-in:
 * `PILOT_SOURCES_ENV=<root>/.poc/pilot/sources.env` setelah `pnpm pilot:sources up` dan `integrasi`.
 */
const ENV_FILE = process.env['PILOT_SOURCES_ENV'];
const DESCRIPTORS = fileURLToPath(new URL('../../../infra/pilot/descriptors', import.meta.url));
const SQL_ENDPOINTS: Record<string, { host: string; port: number }> = {
  'siakad-mock': { host: '127.0.0.1', port: 18586 },
  'simpeg-mock': { host: '127.0.0.1', port: 18587 },
};
const VENDOR_BASE_URL = 'http://127.0.0.1:18588';
const SCOPES = 'publication.records.read academic.students.read employee.lecturers.read';

function readEnvFile(path: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) env[match[1]] = match[2];
  }
  return env;
}

interface Page {
  readonly data: Record<string, unknown>[];
  readonly meta: { readonly next_cursor: string | null };
}

describe.skipIf(ENV_FILE === undefined)('Data Service pilot terhadap sumber tiruan (A2)', () => {
  let testApp: TestApp;
  let pilot: PilotSources;
  let token: string;

  const page = async (path: string): Promise<Page> => {
    const response = await request(testApp.app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body as Page;
  };
  const pages = async (path: string, count: number): Promise<Record<string, unknown>[]> => {
    const records: Record<string, unknown>[] = [];
    let cursor: string | null = null;
    for (let index = 0; index < count; index += 1) {
      const separator = path.includes('?') ? '&' : '?';
      const result = await page(cursor === null ? path : `${path}${separator}cursor=${cursor}`);
      records.push(...result.data);
      cursor = result.meta.next_cursor;
      if (cursor === null) break;
    }
    return records;
  };

  beforeAll(async () => {
    const config = testConfig('http://source.test', {
      PSEUDONYM_KEY_ACADEMIC: 'uji-kunci-pseudonim-academic-0123456789abcd',
    });
    pilot = loadPilotSources({
      directory: DESCRIPTORS,
      config,
      metrics: createDataServiceMetrics(),
      logger: createLogger({ service: 'data-service', version: 'test', level: 'silent' }),
      env: readEnvFile(ENV_FILE ?? ''),
      sqlEndpointFor: (connection) => SQL_ENDPOINTS[connection.host],
      httpBaseUrlFor: () => VENDOR_BASE_URL,
    });
    const keys = await createTestKeys();
    const store = new MemoryPolicyStore();
    store.setPolicy(
      clientPolicy({
        limits: { per_minute: 1_000, per_day: 100_000 },
        grants: [
          grantPolicy(),
          grantPolicy({
            grant_id: '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d03',
            product: 'pilot-academic-students',
            scopes: ['academic.students.read'],
            resources: {
              students: {
                fields: ['student_id', 'organization_id', 'intake_year', 'status', 'updated_at'],
                constraints: [{ attribute: 'organization_id', op: 'in', value: ['TRIN', 'TMS'] }],
              },
            },
          }),
          grantPolicy({
            grant_id: '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d04',
            product: 'pilot-employee-lecturers',
            scopes: ['employee.lecturers.read'],
            resources: {
              lecturers: {
                fields: ['lecturer_id', 'organization_id', 'academic_rank', 'is_active'],
                constraints: [{ attribute: 'organization_id', op: 'in', value: ['TIN'] }],
              },
            },
          }),
        ],
      }),
    );
    testApp = await createTestApp({
      config,
      keys: keys.source,
      store,
      quota: new MemoryQuotaCounter(),
      events: new MemorySecurityEvents(),
      pilot,
    });
    token = await keys.sign({ scope: `profile ${SCOPES}` });
  });

  afterAll(async () => {
    await testApp.app.close();
  });

  it('S3 (view) dan S4 (tabel) siakad memberi halaman identik untuk grant yang sama', async () => {
    const viaView = await pages('/api/v1/pilot/students-s3?page_size=100', 3);
    const viaTable = await pages('/api/v1/pilot/students-s4?page_size=100', 3);
    expect(viaView).toHaveLength(300);
    expect(viaTable).toEqual(viaView);
    for (const record of viaView) {
      expect(Object.keys(record)).toEqual([
        'student_id',
        'organization_id',
        'intake_year',
        'status',
        'updated_at',
      ]);
      expect(['TRIN', 'TMS']).toContain(record['organization_id']);
      expect(String(record['student_id'])).toMatch(/^stu_[a-z2-7]{20}$/);
    }
  });

  it('filter client diiris dengan batas grant di sumber', async () => {
    const records = await pages(
      '/api/v1/pilot/students-s4?status=graduated&intake_year_from=2020&page_size=50',
      2,
    );
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      expect(record['status']).toBe('graduated');
      expect(Number(record['intake_year'])).toBeGreaterThanOrEqual(2020);
      expect(['TRIN', 'TMS']).toContain(record['organization_id']);
    }
  });

  it('S3 PostgreSQL simpeg: batas unit, enum jabatan, dan boolean', async () => {
    const records = await pages('/api/v1/pilot/lecturers-s3?academic_rank=professor', 5);
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      expect(record).toMatchObject({ organization_id: 'TIN', academic_rank: 'professor' });
      expect(typeof record['is_active']).toBe('boolean');
      expect(String(record['lecturer_id'])).toMatch(/^lec_[a-z2-7]{20}$/);
    }
  });

  it('S2 vendor REST: grant API-01, pagination halaman, dan kunci API dari env', async () => {
    const records = await pages('/api/v1/pilot/publications-s2?page_size=20', 3);
    expect(records.length).toBeGreaterThan(20);
    const ids = new Set(records.map((record) => record['publication_id']));
    expect(ids.size).toBe(records.length);
    for (const record of records) {
      expect(String(record['publication_id'])).toMatch(PUBLICATION_ID_PATTERN);
      expect(record['organization_ids']).toContain('TRIN');
      expect(Object.keys(record).sort()).toEqual(
        ['organization_ids', 'publication_id', 'publication_year', 'title', 'updated_at'].sort(),
      );
    }
  });
});
