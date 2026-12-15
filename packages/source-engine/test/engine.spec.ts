import { ApiProblem } from '@apihub/contracts';
import type { HttpConnectionDescriptor, SqlConnectionDescriptor } from '@apihub/source-descriptor';
import { describe, expect, it } from 'vitest';
import {
  Bulkhead,
  BulkheadFullError,
  createEngineRegistry,
  type EngineRegistryOptions,
  encodeCursorState,
  HttpResourceEngine,
  MYSQL_DIALECT,
  readPath,
  RecordDecoder,
  SqlResourceEngine,
  SqlSourceError,
  sqlProblem,
  TokenBucket,
  type ColumnInfo,
  type JsonFetcher,
  type SqlDriver,
  type SqlStatement,
} from '../src/index.js';
import {
  connection,
  httpResource,
  pilotSet,
  RecordingObserver,
  sqlResource,
  testPseudonyms,
} from './fixtures.js';

async function problemOf(promise: Promise<unknown>): Promise<ApiProblem> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiProblem) return error;
    throw error;
  }
  throw new Error('Tidak melempar.');
}

const STUDENT_COLUMNS: [string, ColumnInfo['kind']][] = [
  ['nim', 'text'],
  ['nama', 'text'],
  ['id_prodi', 'integer'],
  ['angkatan', 'integer'],
  ['status_mhs', 'text'],
  ['tgl_lulus', 'date'],
  ['updated_at', 'datetime_naive'],
  ['is_deleted', 'integer'],
];

function studentRow(nim: string, overrides: Record<string, unknown> = {}) {
  return {
    nim,
    nama: "Nu'man Sintetis",
    id_prodi: 1,
    angkatan: 2022,
    status_mhs: 'A',
    tgl_lulus: '0000-00-00',
    updated_at: '2026-11-30 15:15:00',
    ...overrides,
  };
}

class FakeDriver implements SqlDriver {
  readonly dialect = MYSQL_DIALECT;
  readonly timeZone = 'Asia/Jakarta';
  readonly poolSize = 2;
  readonly statements: { statement: SqlStatement; timeoutMs: number }[] = [];
  columnCalls = 0;
  columnsResult: Map<string, ColumnInfo> | Error = new Map(
    STUDENT_COLUMNS.map(([name, kind]) => [name, { kind, dataType: kind, nullable: false }]),
  );
  rows: Record<string, unknown>[] | Error = [];

  select(statement: SqlStatement, timeoutMs: number) {
    this.statements.push({ statement, timeoutMs });
    return this.rows instanceof Error ? Promise.reject(this.rows) : Promise.resolve(this.rows);
  }
  columns() {
    this.columnCalls += 1;
    return this.columnsResult instanceof Error
      ? Promise.reject(this.columnsResult)
      : Promise.resolve(this.columnsResult);
  }
  close() {
    return Promise.resolve();
  }
}

function sqlEngine(driver: FakeDriver, clock = { now: 1_000_000 }) {
  const observer = new RecordingObserver();
  const engine = new SqlResourceEngine({
    descriptor: sqlResource('students-s4'),
    connection: connection('siakad-table') as SqlConnectionDescriptor,
    driver,
    bulkhead: new Bulkhead(2, 4, 1000),
    pseudonyms: testPseudonyms,
    observer,
    now: () => clock.now,
  });
  return { engine, observer, clock };
}

const request = (overrides: Partial<Parameters<SqlResourceEngine['list']>[0]> = {}) => ({
  bounds: { organization_id: { values: ['TRIN'] } },
  pageSize: 2,
  deadline: 1_005_000,
  requestId: 'req-1',
  ...overrides,
});

describe('mesin SQL (S3/S4)', () => {
  it('memetakan baris, memotong page_size + 1, dan membuat kursor keyset', async () => {
    const driver = new FakeDriver();
    driver.rows = [studentRow('2021001'), studentRow('2021002'), studentRow('2021003')];
    const { engine, observer } = sqlEngine(driver);
    const page = await engine.list(request());
    expect(page.records).toHaveLength(2);
    expect(page.records[0]).toEqual({
      student_id: expect.stringMatching(/^stu_[0-9a-f]{20}$/),
      name: "Nu'man Sintetis",
      organization_id: 'TRIN',
      intake_year: 2022,
      status: 'active',
      graduation_date: null,
      updated_at: '2026-11-30T08:15:00Z',
    });
    expect(page.nextCursor).toBe(encodeCursorState({ kind: 'key', key: ['2021002'] }));
    const [first] = driver.statements;
    expect(first?.statement.values).toEqual([0, 1]);
    expect(first?.statement.text).toContain('LIMIT 3');
    expect(first?.timeoutMs).toBe(2000);
    expect(observer.calls).toEqual(['success']);

    driver.rows = [studentRow('2021003')];
    const next = await engine.list(request({ cursor: page.nextCursor ?? '' }));
    expect(next.nextCursor).toBeNull();
    expect(driver.statements[1]?.statement.values).toEqual([0, 1, '2021002']);
    expect(driver.columnCalls).toBe(1);
  });

  it('membuang dan menghitung record tidak valid, 502 bila lebih dari 10% (P-3, P-5)', async () => {
    const driver = new FakeDriver();
    const rows = Array.from({ length: 20 }, (_, i) =>
      studentRow(`20210${String(i).padStart(2, '0')}`),
    );
    rows[3] = studentRow('2021003', { status_mhs: 'X' });
    driver.rows = rows;
    const { engine, observer } = sqlEngine(driver);
    const page = await engine.list(request({ pageSize: 20 }));
    expect(page.records).toHaveLength(19);
    expect(observer.invalid).toBe(1);
    rows[4] = studentRow('2021004', { angkatan: 'dua ribu' });
    rows[5] = studentRow('2021005', { nim: null });
    expect((await problemOf(engine.list(request({ pageSize: 20 })))).code).toBe('UPSTREAM_ERROR');
  });

  it('tidak memanggil sumber bila irisan kosong', async () => {
    const driver = new FakeDriver();
    const { engine } = sqlEngine(driver);
    const page = await engine.list(request({ bounds: { organization_id: { values: ['ZZZ'] } } }));
    expect(page.records).toEqual([]);
    expect(driver.statements).toHaveLength(0);
  });

  it('menolak kursor yang tidak sejenis', async () => {
    const { engine } = sqlEngine(new FakeDriver());
    const cursor = encodeCursorState({ kind: 'page', page: 1, size: 2 }) ?? '';
    expect((await problemOf(engine.list(request({ cursor })))).code).toBe('INVALID_CURSOR');
    const twoKeys = encodeCursorState({ kind: 'key', key: ['a', 'b'] }) ?? '';
    expect((await problemOf(engine.list(request({ cursor: twoKeys })))).code).toBe(
      'INVALID_CURSOR',
    );
  });

  it('menyesuaikan batas waktu server dengan sisa anggaran (K-8)', async () => {
    const driver = new FakeDriver();
    const { engine } = sqlEngine(driver);
    await engine.list(request({ deadline: 1_000_000 + 1_234 }));
    expect(driver.statements[0]?.timeoutMs).toBe(1100);
    expect(driver.statements[0]?.statement.text).toContain('MAX_EXECUTION_TIME(1100)');
    expect((await problemOf(engine.list(request({ deadline: 1_000_120 })))).code).toBe(
      'UPSTREAM_TIMEOUT',
    );
  });

  it('memetakan galat sumber dan memicu introspeksi ulang saat skema berubah', async () => {
    const driver = new FakeDriver();
    const { engine, observer } = sqlEngine(driver);
    driver.rows = new SqlSourceError('timeout', 'lambat');
    expect((await problemOf(engine.list(request()))).code).toBe('UPSTREAM_TIMEOUT');
    driver.rows = new SqlSourceError('unavailable', 'mati');
    const unavailable = await problemOf(engine.list(request()));
    expect(unavailable.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(unavailable.headers['Retry-After']).toBe('30');
    driver.rows = new SqlSourceError('schema', 'kolom hilang');
    expect((await problemOf(engine.list(request()))).code).toBe('UPSTREAM_ERROR');
    expect(observer.calls).toEqual(['timeout', 'unavailable', 'schema']);
    driver.rows = [];
    await engine.list(request());
    expect(driver.columnCalls).toBe(2);
  });

  it('menahan galat introspeksi sesuai jenisnya (P-2, P-4)', async () => {
    const driver = new FakeDriver();
    const { engine, clock } = sqlEngine(driver);
    driver.columnsResult = new Map();
    const first = await problemOf(engine.list(request()));
    expect(first.code).toBe('UPSTREAM_ERROR');
    expect(String((first.cause as Error).message)).toContain('Relasi mhs tidak ditemukan');
    await problemOf(engine.list(request()));
    expect(driver.columnCalls).toBe(1);
    clock.now += 31_000;
    driver.columnsResult = new SqlSourceError('unavailable', 'mati');
    expect((await problemOf(engine.list(request({ deadline: clock.now + 5000 })))).code).toBe(
      'UPSTREAM_UNAVAILABLE',
    );
    clock.now += 6_000;
    driver.columnsResult = new Map(
      STUDENT_COLUMNS.map(([name, kind]) => [name, { kind, dataType: kind, nullable: false }]),
    );
    driver.rows = [];
    await engine.list(request({ deadline: clock.now + 5000 }));
    expect([...(await engine.describe()).keys()]).toContain('nim');
  });

  it('memetakan galat lain ke Problem Details', () => {
    expect(sqlProblem(new BulkheadFullError()).headers['Retry-After']).toBe('1');
    expect(sqlProblem(new SqlSourceError('error', 'x')).code).toBe('UPSTREAM_ERROR');
    expect(sqlProblem(new Error('x')).code).toBe('INTERNAL_ERROR');
    const problem = new ApiProblem('UPSTREAM_TIMEOUT');
    expect(sqlProblem(problem)).toBe(problem);
  });
});

function vendorItem(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id_publikasi: id,
    judul: 'Optimasi Parameter Pemesinan CNC',
    jenis: 'artikel_jurnal',
    tahun: 2025,
    nama_terbitan: null,
    doi: null,
    tautan: null,
    pengindeks: ['SINTA-2'],
    penulis: [
      { nama: 'Dosen Sintetis', nidn: '9900000001', internal: true },
      { nama: 'A. Mitra', nidn: null, internal: false },
    ],
    unit: ['TRIN'],
    diubah_pada: '2026-11-30T15:15:00+07:00',
    ...overrides,
  };
}

function httpEngine(fetchJson: JsonFetcher, limiter?: TokenBucket) {
  const observer = new RecordingObserver();
  const waits: number[] = [];
  const engine = new HttpResourceEngine({
    descriptor: httpResource('publications-s2'),
    connection: connection('vendor-publikasi') as HttpConnectionDescriptor,
    fetchJson,
    ...(limiter ? { limiter } : {}),
    secret: (name) =>
      name === 'SOURCE_VENDOR_API_KEY' ? 'kunci-uji-vendor-0123456789' : undefined,
    pseudonyms: testPseudonyms,
    observer,
    now: () => 1_000_000,
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
  });
  return { engine, observer, waits };
}

describe('mesin HTTP (S2)', () => {
  it('menerjemahkan batas ke parameter sumber dan memetakan field berbahasa Indonesia', async () => {
    const calls: { url: URL; headers: Readonly<Record<string, string>> }[] = [];
    const { engine } = httpEngine((url, headers) => {
      calls.push({ url, headers });
      return Promise.resolve({
        body: { data: [vendorItem('P000001'), vendorItem('P000002')] },
        elapsedMs: 12,
      });
    });
    const page = await engine.list({
      bounds: {
        organization_ids: { values: ['TRIN', 'TMS'] },
        publication_year: { min: 2020, max: 2025 },
        publication_type: { values: ['journal_article'] },
        updated_at: { min: '2026-01-01T00:00:00Z' },
      },
      pageSize: 2,
      deadline: 1_005_000,
      requestId: 'req-2',
      traceparent: '00-0123456789abcdef0123456789abcdef-0123456789abcdef-01',
    });
    const [call] = calls;
    expect(`${call?.url.origin ?? ''}${call?.url.pathname ?? ''}`).toBe(
      'http://vendor-mock:3000/api/v2/publikasi',
    );
    expect(Object.fromEntries(call?.url.searchParams ?? [])).toEqual({
      unit: 'TRIN,TMS',
      tahun_dari: '2020',
      tahun_sampai: '2025',
      jenis: 'artikel_jurnal',
      diubah_sejak: '2026-01-01T00:00:00Z',
      halaman: '1',
      per_halaman: '2',
    });
    expect(call?.headers).toMatchObject({
      'X-Api-Key': 'kunci-uji-vendor-0123456789',
      'X-Request-ID': 'req-2',
      traceparent: '00-0123456789abcdef0123456789abcdef-0123456789abcdef-01',
    });
    expect(page.records[0]).toEqual({
      publication_id: expect.stringMatching(/^pub_/),
      title: 'Optimasi Parameter Pemesinan CNC',
      publication_type: 'journal_article',
      publication_year: 2025,
      venue_name: null,
      doi: null,
      url: null,
      indexing: ['SINTA-2'],
      authors: [
        {
          display_name: 'Dosen Sintetis',
          lecturer_id: expect.stringMatching(/^lec_/),
          is_internal: true,
        },
        { display_name: 'A. Mitra', lecturer_id: null, is_internal: false },
      ],
      organization_ids: ['TRIN'],
      updated_at: '2026-11-30T08:15:00Z',
    });
    expect(page.nextCursor).toBe(encodeCursorState({ kind: 'page', page: 2, size: 2 }));
    expect(page.upstreamMs).toBe(12);
  });

  it('melanjutkan halaman dari kursor dan berhenti di halaman tidak penuh', async () => {
    const urls: URL[] = [];
    const { engine } = httpEngine((url) => {
      urls.push(url);
      return Promise.resolve({ body: { data: [vendorItem('P000003')] }, elapsedMs: 1 });
    });
    const page = await engine.list({
      bounds: { publication_year: { values: [2025] } },
      cursor: encodeCursorState({ kind: 'page', page: 2, size: 2 }) ?? '',
      pageSize: 50,
      deadline: 1_005_000,
      requestId: 'r',
    });
    expect(urls[0]?.searchParams.get('halaman')).toBe('2');
    expect(urls[0]?.searchParams.get('per_halaman')).toBe('2');
    expect(page.pageSize).toBe(2);
    expect(page.nextCursor).toBeNull();
    const single = await problemOf(
      engine.list({
        bounds: { publication_year: { values: [2025] } },
        cursor: encodeCursorState({ kind: 'page', page: 2, size: 500 }) ?? '',
        pageSize: 20,
        deadline: 1_005_000,
        requestId: 'r',
      }),
    );
    expect(single.code).toBe('INVALID_CURSOR');
  });

  it('menolak halaman yang tidak sesuai kontrak dan record tidak valid berlebih', async () => {
    let body: unknown = { data: 'bukan larik' };
    const { engine, observer } = httpEngine(() => Promise.resolve({ body, elapsedMs: 1 }));
    const list = () =>
      engine.list({ bounds: {}, pageSize: 2, deadline: 1_005_000, requestId: 'r' });
    expect((await problemOf(list())).code).toBe('UPSTREAM_ERROR');
    body = { data: [vendorItem('P1'), vendorItem('P2'), vendorItem('P3')] };
    expect((await problemOf(list())).code).toBe('UPSTREAM_ERROR');
    body = { data: [vendorItem('P1'), vendorItem('P2', { jenis: 'jenis_baru' })] };
    expect((await problemOf(list())).code).toBe('UPSTREAM_ERROR');
    expect(observer.invalid).toBe(1);
    body = { data: [vendorItem('P1', { diubah_pada: '2026-11-30 15:15:00' })] };
    expect((await problemOf(list())).code).toBe('UPSTREAM_ERROR');
  });

  it('menggagalkan batas yang tidak dipetakan dan nilai berkoma', async () => {
    const { engine } = httpEngine(() => Promise.resolve({ body: { data: [] }, elapsedMs: 1 }));
    const list = (bounds: Record<string, { values?: (string | number)[]; min?: number }>) =>
      engine.list({ bounds, pageSize: 2, deadline: 1_005_000, requestId: 'r' });
    expect((await problemOf(list({ title: { values: ['x'] } }))).code).toBe('INTERNAL_ERROR');
    expect((await problemOf(list({ organization_ids: { values: ['A,B'] } }))).code).toBe(
      'INTERNAL_ERROR',
    );
    expect((await list({ publication_type: { values: ['tidak_ada'] } })).records).toEqual([]);
  });

  it('menghormati batas laju koneksi', async () => {
    let now = 0;
    const limiter = new TokenBucket(2, () => now);
    const { engine, waits, observer } = httpEngine(
      () => Promise.resolve({ body: { data: [] }, elapsedMs: 1 }),
      limiter,
    );
    const list = (deadline: number) =>
      engine.list({ bounds: {}, pageSize: 2, deadline, requestId: 'r' });
    await list(1_005_000);
    await list(1_005_000);
    await list(1_005_000);
    expect(waits).toEqual([500]);
    const rejected = await problemOf(list(1_000_200));
    expect(rejected.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(observer.calls).toEqual(['bulkhead_full']);
    now = 10_000;
    await list(1_005_000);
  });

  it('menolak konfigurasi berbahaya saat start', () => {
    const descriptor = httpResource('publications-s2');
    const base = connection('vendor-publikasi') as HttpConnectionDescriptor;
    const make = (overrides: Partial<HttpConnectionDescriptor>, secret = 'kunci-uji-vendor') =>
      new HttpResourceEngine({
        descriptor,
        connection: { ...base, ...overrides } as HttpConnectionDescriptor,
        fetchJson: () => Promise.resolve({ body: {}, elapsedMs: 0 }),
        secret: () => secret,
        pseudonyms: testPseudonyms,
        observer: new RecordingObserver(),
      });
    expect(() => make({}, 'ada\nbaris')).toThrow(/tidak sah/);
    expect(() =>
      make({ auth: { type: 'api_key', in: 'header', name: 'Host', value_env: 'SOURCE_X' } }),
    ).toThrow(/dikelola runtime/);
    expect(() =>
      make({ auth: { type: 'api_key', in: 'query', name: 'halaman', value_env: 'SOURCE_X' } }),
    ).toThrow(/parameter halaman/);
    expect(() => make({ auth: { type: 'bearer', token_env: 'SOURCE_X' } })).not.toThrow();
    expect(() => make({ auth: { type: 'none' } })).not.toThrow();
  });
});

describe('mesin HTTP: paginasi offset dan kursor sumber', () => {
  function withPagination(pagination: unknown, query: Record<string, unknown> = {}) {
    const base = httpResource('publications-s2');
    const descriptor = {
      ...base,
      source: { ...base.source, pagination, query: { ...base.source.query, ...query } },
    } as typeof base;
    const urls: URL[] = [];
    let body: unknown = { data: [] };
    const engine = new HttpResourceEngine({
      descriptor,
      connection: {
        ...(connection('vendor-publikasi') as HttpConnectionDescriptor),
        auth: { type: 'bearer', token_env: 'SOURCE_TOKEN' },
      },
      fetchJson: (url) => {
        urls.push(url);
        return Promise.resolve({ body, elapsedMs: 1 });
      },
      secret: () => 'token-uji',
      pseudonyms: testPseudonyms,
      observer: new RecordingObserver(),
    });
    return {
      engine,
      urls,
      setBody: (value: unknown) => {
        body = value;
      },
    };
  }
  const list = (engine: HttpResourceEngine, cursor?: string, bounds = {}) =>
    engine.list({
      bounds,
      ...(cursor ? { cursor } : {}),
      pageSize: 1,
      deadline: Date.now() + 5000,
      requestId: 'r',
    });

  it('menunggu token laju dengan jam dan tidur bawaan', async () => {
    const limiter = new TokenBucket(20, () => 0);
    const engine = new HttpResourceEngine({
      descriptor: httpResource('publications-s2'),
      connection: connection('vendor-publikasi') as HttpConnectionDescriptor,
      fetchJson: () => Promise.resolve({ body: { data: [] }, elapsedMs: 1 }),
      limiter,
      secret: () => 'kunci-uji-vendor',
      pseudonyms: testPseudonyms,
      observer: new RecordingObserver(),
    });
    for (let i = 0; i < 20; i += 1) limiter.reserve(0);
    const started = Date.now();
    await list(engine);
    expect(Date.now() - started).toBeGreaterThanOrEqual(40);
  });

  it('offset', async () => {
    const { engine, urls, setBody } = withPagination({
      type: 'offset',
      offset_param: 'mulai',
      limit_param: 'jumlah',
      size_max: 100,
    });
    setBody({ data: [vendorItem('P1')] });
    const first = await list(engine);
    expect(urls[0]?.searchParams.get('mulai')).toBe('0');
    expect(first.nextCursor).toBe(encodeCursorState({ kind: 'offset', offset: 1, size: 1 }));
    await list(engine, first.nextCursor ?? '');
    expect(urls[1]?.searchParams.get('mulai')).toBe('1');
  });

  it('kursor sumber dan gaya parameter repeat', async () => {
    const { engine, urls, setBody } = withPagination(
      {
        type: 'cursor',
        cursor_param: 'setelah',
        size_param: 'batas',
        next_cursor_path: 'meta.lanjut',
        size_max: 100,
      },
      { publication_type: { in: { param: 'jenis', style: 'repeat' } } },
    );
    setBody({ data: [vendorItem('P1')], meta: { lanjut: 'tok-2' } });
    const first = await list(engine, undefined, {
      publication_type: { values: ['journal_article', 'book'] },
    });
    expect(urls[0]?.searchParams.getAll('jenis')).toEqual(['artikel_jurnal', 'buku']);
    expect(urls[0]?.searchParams.has('setelah')).toBe(false);
    expect(first.nextCursor).toBe(encodeCursorState({ kind: 'token', token: 'tok-2' }));
    setBody({ data: [], meta: { lanjut: null } });
    const last = await list(engine, first.nextCursor ?? '');
    expect(urls[1]?.searchParams.get('setelah')).toBe('tok-2');
    expect(last.nextCursor).toBeNull();
    setBody({ data: [], meta: { lanjut: 42 } });
    expect((await problemOf(list(engine))).code).toBe('UPSTREAM_ERROR');
    setBody({ data: [], meta: { lanjut: 'x'.repeat(300) } });
    expect((await problemOf(list(engine))).code).toBe('UPSTREAM_ERROR');
    expect((await problemOf(list(engine, '{"p":1,"s":1}'))).code).toBe('INVALID_CURSOR');
  });
});

describe('komponen pendukung', () => {
  it('readPath hanya membaca properti milik sendiri', () => {
    const value = JSON.parse('{"a":{"b":1},"__proto__":{"x":2}}') as unknown;
    expect(readPath(value, 'a.b')).toBe(1);
    expect(readPath(value, 'a.c')).toBeUndefined();
    expect(readPath({}, 'constructor')).toBeUndefined();
    expect(readPath({ a: [1] }, 'a.length')).toBeUndefined();
    expect(readPath(null, 'a')).toBeUndefined();
  });

  it('RecordDecoder gagal start bila kunci pseudonim tidak ada', () => {
    expect(
      () =>
        new RecordDecoder(httpResource('publications-s2'), () => undefined, {
          read: readPath,
          context: () => ({}),
        }),
    ).toThrow(/Kunci pseudonim domain publication/);
  });

  it('bulkhead membatasi, mengantre, dan menyerahkan slot', async () => {
    const bulkhead = new Bulkhead(1, 1, 50);
    const release = await bulkhead.acquire(Date.now() + 1000);
    const waiting = bulkhead.acquire(Date.now() + 1000);
    await expect(bulkhead.acquire(Date.now() + 1000)).rejects.toBeInstanceOf(BulkheadFullError);
    release();
    release();
    const second = await waiting;
    expect(bulkhead.inUse).toBe(1);
    second();
    expect(bulkhead.inUse).toBe(0);
    const hold = await bulkhead.acquire(Date.now() + 1000);
    await expect(bulkhead.acquire(Date.now() + 1000)).rejects.toBeInstanceOf(BulkheadFullError);
    await expect(bulkhead.acquire(Date.now() - 1)).rejects.toBeInstanceOf(BulkheadFullError);
    hold();
  });

  it('token bucket memesan token sampai batas tunggu', () => {
    let now = 0;
    const bucket = new TokenBucket(5, () => now);
    for (let i = 0; i < 5; i += 1) expect(bucket.reserve(0)).toBe(0);
    expect(bucket.reserve(100)).toBeNull();
    expect(bucket.reserve(200)).toBe(200);
    now = 1_000;
    expect(bucket.reserve(0)).toBe(0);
  });
});

describe('registri mesin', () => {
  const env: EngineRegistryOptions['env'] = {
    SOURCE_SIAKAD_TABLE_USER: 'apihub_tabel',
    SOURCE_SIAKAD_TABLE_PASSWORD: 'rahasia',
    SOURCE_SIAKAD_VIEW_USER: 'apihub_view',
    SOURCE_SIAKAD_VIEW_PASSWORD: 'rahasia',
    SOURCE_SIMPEG_VIEW_USER: 'apihub_view',
    SOURCE_SIMPEG_VIEW_PASSWORD: 'rahasia',
    SOURCE_VENDOR_API_KEY: 'kunci-uji-vendor-0123456789',
  };
  const options = {
    env,
    pseudonyms: testPseudonyms,
    fetcherFor: () => () => Promise.resolve({ body: { data: [] }, elapsedMs: 0 }),
    observerFor: () => new RecordingObserver(),
    onBackgroundError: () => undefined,
  };

  it('merakit mesin per deskriptor tanpa membuka koneksi', async () => {
    const registry = createEngineRegistry(pilotSet(), {
      ...options,
      descriptorIds: ['students-s3', 'students-s4', 'lecturers-s3', 'publications-s2'],
    });
    expect(registry.ids).toEqual(['students-s3', 'students-s4', 'lecturers-s3', 'publications-s2']);
    expect(registry.get('students-s4')).toBeInstanceOf(SqlResourceEngine);
    expect(registry.get('publications-s2')).toBeInstanceOf(HttpResourceEngine);
    expect(registry.get('students-s5')).toBeUndefined();
    await registry.close();
  });

  it('base_url pengganti hanya mengubah origin panggilan http', async () => {
    const urls: URL[] = [];
    const registry = createEngineRegistry(pilotSet(), {
      ...options,
      descriptorIds: ['publications-s2'],
      fetcherFor: () => (url) => {
        urls.push(url);
        return Promise.resolve({ body: { data: [] }, elapsedMs: 0 });
      },
      httpBaseUrlFor: () => 'http://127.0.0.1:18588',
    });
    await registry.get('publications-s2')?.list({
      bounds: {},
      pageSize: 5,
      deadline: Date.now() + 5_000,
      requestId: 'req-base-url',
    });
    expect(urls[0]?.origin).toBe('http://127.0.0.1:18588');
    expect(urls[0]?.pathname).toBe('/api/v2/publikasi');
    await registry.close();
  });

  it('gagal start untuk kekurangan konfigurasi', () => {
    const make =
      (ids: string[], overrides: Partial<typeof options> = {}) =>
      () =>
        createEngineRegistry(pilotSet(), { ...options, ...overrides, descriptorIds: ids });
    expect(make(['students-s5'])).toThrow(/replica/);
    expect(make(['tidak-ada'])).toThrow(/tidak ada di kumpulan/);
    expect(make(['students-s4'], { env: {} })).toThrow(/SOURCE_SIAKAD_TABLE_USER/);
    expect(make(['students-s4'], { pseudonyms: () => undefined })).toThrow(/academic/);
  });
});
