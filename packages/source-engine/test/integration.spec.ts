import { readFileSync } from 'node:fs';
import type { HttpConnectionDescriptor } from '@apihub/source-descriptor';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createEngineRegistry,
  createMysqlDriver,
  SqlResourceEngine,
  SqlSourceError,
  type EngineRegistry,
  type ListRequest,
} from '../src/index.js';
import { connection, pilotSet, RecordingObserver, testPseudonyms } from './fixtures.js';

/**
 * Uji terhadap sumber tiruan pilot yang hidup (`pnpm pilot:sources up` dan `integrasi`). Opt-in:
 * `PILOT_SOURCES_ENV=<root>/.poc/pilot/sources.env`. Host Docker dipetakan ke port host 1858x.
 */
const ENV_FILE = process.env['PILOT_SOURCES_ENV'];
const ENDPOINTS: Record<string, { host: string; port: number }> = {
  'siakad-mock': { host: '127.0.0.1', port: 18586 },
  'simpeg-mock': { host: '127.0.0.1', port: 18587 },
};

function readEnvFile(path: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match?.[1]) env[match[1]] = match[2] ?? '';
  }
  return env;
}

describe.skipIf(ENV_FILE === undefined)('mesin SQL terhadap sumber tiruan pilot', () => {
  let registry: EngineRegistry;
  let env: Record<string, string>;
  const observers = new Map<string, RecordingObserver>();
  const request = (overrides: Partial<ListRequest> = {}): ListRequest => ({
    bounds: { organization_id: { values: ['TRIN'] } },
    pageSize: 100,
    deadline: Date.now() + 5_000,
    requestId: 'uji-integrasi',
    ...overrides,
  });
  const engine = (id: string) => {
    const found = registry.get(id);
    if (!found) throw new Error(`Mesin ${id} tidak ada.`);
    return found;
  };

  beforeAll(() => {
    env = readEnvFile(ENV_FILE ?? '');
    registry = createEngineRegistry(pilotSet(), {
      descriptorIds: ['students-s3', 'students-s4', 'lecturers-s3'],
      env,
      pseudonyms: testPseudonyms,
      fetcherFor: () => () => Promise.reject(new Error('tidak dipakai')),
      observerFor: (id) => {
        const observer = new RecordingObserver();
        observers.set(id, observer);
        return observer;
      },
      onBackgroundError: () => undefined,
      sqlEndpointFor: (descriptor) => ENDPOINTS[descriptor.host],
    });
  });

  afterAll(async () => {
    await registry?.close();
  });

  it('S4 membaca tabel siakad.mhs: batas, keyset, null_values, dan kode tak dikenal (P-5)', async () => {
    const s4 = engine('students-s4');
    const seen = new Set<string>();
    let cursor: string | undefined;
    let graduatedNull = 0;
    for (let page = 0; page < 40; page += 1) {
      const result = await s4.list(request(cursor ? { cursor } : {}));
      for (const record of result.records) {
        expect(record['organization_id']).toBe('TRIN');
        expect(seen.has(String(record['student_id']))).toBe(false);
        seen.add(String(record['student_id']));
        if (record['graduation_date'] === null) graduatedNull += 1;
        expect(String(record['updated_at'])).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      }
      if (result.nextCursor === null) break;
      cursor = result.nextCursor;
    }
    expect(seen.size).toBeGreaterThan(1000);
    expect(graduatedNull).toBeGreaterThan(0);
    expect(observers.get('students-s4')?.invalid).toBeGreaterThan(0);
    const columns = await (s4 as SqlResourceEngine).describe();
    expect(columns.get('tgl_lulus')?.kind).toBe('date');
    expect(columns.get('updated_at')?.kind).toBe('datetime_naive');
  });

  it('S3 lewat view menghasilkan record yang sama dengan S4 untuk batas yang sama', async () => {
    const bounds = {
      organization_id: { values: ['TMS'] },
      intake_year: { min: 2021, max: 2022 },
      status: { values: ['active'] },
    };
    const viaView = await engine('students-s3').list(request({ bounds }));
    const viaTable = await engine('students-s4').list(request({ bounds }));
    expect(viaView.records.length).toBe(100);
    expect(viaView.records).toEqual(viaTable.records);
    expect(viaView.nextCursor).toBe(viaTable.nextCursor);
  });

  it('S3 PostgreSQL: boolean, enum, dan timestamptz', async () => {
    const result = await engine('lecturers-s3').list(
      request({
        // Sintetis simpeg: Guru Besar hanya ada di unit TPL, TIN, dan AKT.
        bounds: {
          organization_id: { values: ['TIN', 'TMS'] },
          academic_rank: { values: ['professor'] },
        },
      }),
    );
    expect(result.records.length).toBeGreaterThan(0);
    for (const record of result.records) {
      expect(record['organization_id']).toBe('TIN');
      expect(record['academic_rank']).toBe('professor');
      expect(typeof record['is_active']).toBe('boolean');
      expect(String(record['lecturer_id'])).toMatch(/^lec_/);
      expect(String(record['updated_at'])).toMatch(/Z$/);
    }
    const columns = await (engine('lecturers-s3') as SqlResourceEngine).describe();
    expect(columns.get('updated_at')?.kind).toBe('datetime_tz');
  });

  it('filter datetime lokal WIB ke kolom DATETIME tanpa zona', async () => {
    const since = '2026-06-01T00:00:00Z';
    const result = await engine('students-s4').list(
      request({ bounds: { organization_id: { values: ['TRIN'] }, updated_at: { min: since } } }),
    );
    expect(result.records.length).toBeGreaterThan(0);
    for (const record of result.records) {
      expect(String(record['updated_at']) >= since).toBe(true);
    }
  });

  it('sesi sumber hanya-baca', async () => {
    const siakad = connection('siakad-table');
    if (siakad.kind === 'http') throw new Error('bukan SQL');
    const driver = createMysqlDriver(
      siakad,
      {
        user: env['SOURCE_SIAKAD_TABLE_USER'] ?? '',
        password: env['SOURCE_SIAKAD_TABLE_PASSWORD'] ?? '',
      },
      () => undefined,
      ENDPOINTS['siakad-mock'],
    );
    try {
      await expect(
        driver.select({ text: "UPDATE mhs SET nama = nama WHERE nim = ''", values: [] }, 1000),
      ).rejects.toBeInstanceOf(SqlSourceError);
    } finally {
      await driver.close();
    }
  });

  it('kredensial salah menjadi 503 tanpa membocorkan sandi', async () => {
    const broken = createEngineRegistry(pilotSet(), {
      descriptorIds: ['lecturers-s3'],
      env: { ...env, SOURCE_SIMPEG_VIEW_PASSWORD: 'sandi_salah' },
      pseudonyms: testPseudonyms,
      fetcherFor: (_connection: HttpConnectionDescriptor) => () => Promise.reject(new Error('x')),
      observerFor: () => new RecordingObserver(),
      onBackgroundError: () => undefined,
      sqlEndpointFor: (descriptor) => ENDPOINTS[descriptor.host],
    });
    try {
      const error = await broken
        .get('lecturers-s3')
        ?.list(request())
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE' });
      expect(JSON.stringify(error)).not.toContain('sandi_salah');
    } finally {
      await broken.close();
    }
  });
});
