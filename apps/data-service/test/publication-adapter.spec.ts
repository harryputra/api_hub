import { ApiProblem, PUBLICATION_ID_PATTERN, LECTURER_ID_PATTERN } from '@apihub/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  PublicationAdapter,
  type PublicationListRequest,
} from '../src/adapters/publication/publication.adapter.js';
import { Pseudonymizer } from '../src/adapters/pseudonym.js';
import {
  DEFAULT_RESILIENCE,
  ResilientSourceClient,
  type CircuitState,
  type ResilienceSettings,
} from '../src/adapters/resilient-source.js';
import { pagedHandler, sourceRecord, startStubSource, type StubSource } from './support.js';

const FAST: ResilienceSettings = {
  ...DEFAULT_RESILIENCE,
  // Cukup longgar untuk panggilan pertama saat file uji lain mem-boot aplikasi secara paralel,
  // tetap di bawah sumber lambat buatan (1 detik) pada uji RS-03.
  callTimeoutMs: 750,
  retryMinRemainingMs: 200,
  retryJitterMs: [10, 20],
  volumeThreshold: 4,
  resetTimeoutMs: 60_000,
  maxConcurrent: 2,
};

interface Harness {
  readonly adapter: PublicationAdapter;
  readonly client: ResilientSourceClient;
  readonly outcomes: string[];
  readonly circuit: CircuitState[];
  readonly invalid: number[];
}

function harness(source: StubSource, settings: ResilienceSettings = FAST): Harness {
  const outcomes: string[] = [];
  const circuit: CircuitState[] = [];
  const invalid: number[] = [];
  const client = new ResilientSourceClient(
    { call: (outcome) => outcomes.push(outcome), circuit: (state) => circuit.push(state) },
    settings,
    () => 0,
  );
  const adapter = new PublicationAdapter(
    client,
    source.url,
    {
      publication: new Pseudonymizer('pub_', 'uji-kunci-pseudonim-publication-0123456789'),
      lecturer: new Pseudonymizer('lec_', 'uji-kunci-pseudonim-employee-0123456789abcd'),
    },
    (count) => invalid.push(count),
  );
  return { adapter, client, outcomes, circuit, invalid };
}

function request(overrides: Partial<PublicationListRequest> = {}): PublicationListRequest {
  return {
    bounds: {},
    pageSize: 20,
    requestId: 'req-uji-0001',
    deadline: Date.now() + 2_000,
    ...overrides,
  };
}

async function problemOf(promise: Promise<unknown>): Promise<ApiProblem> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiProblem) return error;
    throw error;
  }
  throw new Error('Seharusnya gagal.');
}

describe('PublicationAdapter', () => {
  let source: StubSource;
  const harnesses: Harness[] = [];
  const make = (settings?: ResilienceSettings) => {
    const created = harness(source, settings);
    harnesses.push(created);
    return created;
  };

  beforeAll(async () => {
    source = await startStubSource(pagedHandler([]));
  });
  afterEach(() => {
    harnesses.splice(0).forEach((created) => created.client.shutdown());
    source.requests.length = 0;
  });
  afterAll(async () => {
    await source.close();
  });

  it('memetakan record sumber ke model kanonik dengan pseudonim dan membuang field baru (NT-04)', async () => {
    source.handler = pagedHandler([
      sourceRecord({ id: 'P000001', units: ['TRIN'], extra: { nip_rahasia: '1987' } }),
    ]);
    const page = await make().adapter.list(request());
    expect(page.records).toHaveLength(1);
    const record = page.records[0];
    expect(record?.publication_id).toMatch(PUBLICATION_ID_PATTERN);
    expect(record?.publication_type).toBe('journal_article');
    expect(record?.authors[0]?.lecturer_id).toMatch(LECTURER_ID_PATTERN);
    expect(record?.authors[1]).toEqual({
      display_name: 'A. Mitra',
      lecturer_id: null,
      is_internal: false,
    });
    expect(record).not.toHaveProperty('nip_rahasia');
    expect(JSON.stringify(page)).not.toContain('P000001');
    expect(page.dataAsOf).toBe('2026-12-07T03:00:00Z');
    expect(page.nextKey).toBeNull();
  });

  it('menerjemahkan filter efektif ke parameter sumber dan meneruskan X-Request-ID', async () => {
    source.handler = pagedHandler([]);
    await make().adapter.list(
      request({
        bounds: {
          organization_ids: { values: ['TRIN', 'TMS'] },
          publication_year: { values: [2025], min: 2020, max: 2026 },
        },
        type: 'conference_paper',
        updatedSince: '2026-01-01T00:00:00.000Z',
        after: 'P000010',
        pageSize: 5,
      }),
    );
    const sent = source.requests[0];
    expect(Object.fromEntries(sent?.searchParams ?? [])).toEqual({
      units: 'TRIN,TMS',
      years: '2025',
      year_min: '2020',
      year_max: '2026',
      type: 'PROCEEDING',
      updated_since: '2026-01-01T00:00:00.000Z',
      after: 'P000010',
      limit: '5',
    });
  });

  it('atribut batas yang tidak didukung gagal 500, tidak diabaikan', async () => {
    const problem = await problemOf(
      make().adapter.list(request({ bounds: { indexing: { values: ['SINTA-1'] } } })),
    );
    expect(problem.code).toBe('INTERNAL_ERROR');
    expect(source.requests).toHaveLength(0);
  });

  it('record tidak valid dibuang dan dihitung; lebih dari 10% menjadi 502', async () => {
    const valid = Array.from({ length: 10 }, (_, index) =>
      sourceRecord({ id: `P00010${index}`, units: ['TRIN'] }),
    );
    source.handler = pagedHandler([...valid, { id: 'P000200', title: 42 }]);
    const created = make();
    const page = await created.adapter.list(request({ pageSize: 20 }));
    expect(page.records).toHaveLength(10);
    expect(created.invalid).toEqual([1]);
    source.handler = pagedHandler([...valid.slice(0, 5), { id: 'P000300' }]);
    expect((await problemOf(created.adapter.list(request()))).code).toBe('UPSTREAM_ERROR');
  });

  it('halaman yang tidak sesuai kontrak menjadi 502', async () => {
    source.handler = (_url, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"data":[]}');
    };
    expect((await problemOf(make().adapter.list(request()))).code).toBe('UPSTREAM_ERROR');
    source.handler = (_url, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('bukan json');
    };
    expect((await problemOf(make().adapter.list(request()))).code).toBe('UPSTREAM_ERROR');
  });

  it('retry satu kali untuk 503 lalu berhasil', async () => {
    let calls = 0;
    source.handler = (url, res) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(503);
        res.end();
        return;
      }
      pagedHandler([sourceRecord({ id: 'P000001', units: ['TRIN'] })])(url, res);
    };
    const created = make();
    const page = await created.adapter.list(request());
    expect(page.records).toHaveLength(1);
    expect(created.outcomes).toEqual(['http_status', 'success']);
  });

  it('tidak retry untuk 500 maupun 4xx; keduanya 502', async () => {
    source.handler = (_url, res) => {
      res.writeHead(500);
      res.end();
    };
    const created = make();
    expect((await problemOf(created.adapter.list(request()))).code).toBe('UPSTREAM_ERROR');
    source.handler = (_url, res) => {
      res.writeHead(400);
      res.end();
    };
    expect((await problemOf(created.adapter.list(request()))).code).toBe('UPSTREAM_ERROR');
    expect(source.requests).toHaveLength(2);
  });

  it('sumber lambat menjadi 504 UPSTREAM_TIMEOUT tanpa retry (RS-03)', async () => {
    source.handler = (url, res) => {
      setTimeout(() => pagedHandler([])(url, res), 1_000);
    };
    const problem = await problemOf(make().adapter.list(request()));
    expect(problem.code).toBe('UPSTREAM_TIMEOUT');
    expect(source.requests).toHaveLength(1);
  });

  it('sumber mati menjadi 503 dengan Retry-After, lalu circuit terbuka (RS-03)', async () => {
    const dead = await startStubSource(pagedHandler([]));
    await dead.close();
    const created = harness(dead);
    harnesses.push(created);
    const first = await problemOf(created.adapter.list(request()));
    expect(first.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(first.headers['Retry-After']).toBe('30');
    for (let attempt = 0; attempt < 3; attempt += 1)
      await problemOf(created.adapter.list(request()));
    expect(created.circuit).toContain('open');
    const open = await problemOf(created.adapter.list(request()));
    expect(open.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(created.outcomes.at(-1)).toBe('circuit_open');
  });

  it('bulkhead penuh ditolak 503 tanpa antrean', async () => {
    let releaseAll: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (releaseAll = resolve));
    source.handler = (url, res) => {
      void gate.then(() => pagedHandler([])(url, res));
    };
    const created = make({ ...FAST, callTimeoutMs: 2_000 });
    const running = [created.adapter.list(request()), created.adapter.list(request())];
    await new Promise((resolve) => setTimeout(resolve, 50));
    const rejected = await problemOf(created.adapter.list(request()));
    expect(rejected.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(rejected.headers['Retry-After']).toBe('1');
    releaseAll();
    await Promise.all(running);
  });

  it('anggaran habis sebelum panggilan menjadi 504', async () => {
    const problem = await problemOf(make().adapter.list(request({ deadline: Date.now() - 1 })));
    expect(problem.code).toBe('UPSTREAM_TIMEOUT');
  });
});
