import { describe, expect, it } from 'vitest';
import { generateDataset, type SourcePublication } from '../src/dataset.js';
import {
  apiKeyMatches,
  lecturerNidn,
  LATENCY_SPIKE_MAX_MS,
  LATENCY_SPIKE_MIN_MS,
  parseVendorQuery,
  pickLatency,
  queryVendor,
  TokenBucket,
  toVendorPublication,
  toWibDateTime,
  VendorQueryError,
} from '../src/vendor-api.js';

const { publications } = generateDataset(20_261_207);

function parseError(raw: Record<string, unknown>): VendorQueryError {
  try {
    parseVendorQuery(raw);
  } catch (error) {
    if (error instanceof VendorQueryError) return error;
    throw error;
  }
  throw new Error('parseVendorQuery seharusnya menolak kueri ini.');
}

function samplePublication(overrides: Partial<SourcePublication> = {}): SourcePublication {
  return {
    id: 'P000042',
    title: 'Analisis Sistem Kendali PID',
    type: 'BOOK_CHAPTER',
    year: 2026,
    venue: null,
    doi: null,
    url: 'https://example.org/publikasi/P000042',
    indexing: [],
    authors: [
      { name: 'Dewi Lestari', lecturer_id: 'SYN-L0001' },
      { name: 'A. Hakim', lecturer_id: null },
    ],
    units: ['TMS', 'TRIN'],
    updated_at: '2026-11-30T08:15:00Z',
    ...overrides,
  };
}

describe('parseVendorQuery', () => {
  it('memakai halaman 1 dan per_halaman 20 tanpa parameter', () => {
    expect(parseVendorQuery({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('mengurai semua parameter yang dikenal', () => {
    const query = parseVendorQuery({
      halaman: '3',
      per_halaman: '100',
      unit: 'TRIN,TMS',
      tahun: '2025',
      tahun_dari: '2020',
      tahun_sampai: '2026',
      jenis: 'artikel_jurnal,prosiding',
      diubah_sejak: '2026-01-01T07:00:00+07:00',
    });
    expect(query).toMatchObject({
      page: 3,
      pageSize: 100,
      year: 2025,
      yearFrom: 2020,
      yearTo: 2026,
    });
    expect(query.units).toEqual(new Set(['TRIN', 'TMS']));
    expect(query.types).toEqual(new Set(['artikel_jurnal', 'prosiding']));
    expect(query.changedSince).toBe(Date.UTC(2026, 0, 1));
  });

  it('menerima satu kode jenis, offset negatif, dan pecahan detik', () => {
    expect(parseVendorQuery({ jenis: 'paten' }).types).toEqual(new Set(['paten']));
    expect(parseVendorQuery({ diubah_sejak: '2025-12-31T19:00:00-05:00' }).changedSince).toBe(
      Date.UTC(2026, 0, 1),
    );
    expect(parseVendorQuery({ diubah_sejak: '2026-01-01T00:00:00.250Z' }).changedSince).toBe(
      Date.UTC(2026, 0, 1) + 250,
    );
    expect(parseVendorQuery({ halaman: '100000' }).page).toBe(100_000);
  });

  it.each([
    [{ foo: '1' }, 'foo'],
    [{ halaman: '0' }, 'halaman'],
    [{ halaman: '100001' }, 'halaman'],
    [{ halaman: 'dua' }, 'halaman'],
    [{ halaman: '-1' }, 'halaman'],
    [{ per_halaman: '0' }, 'per_halaman'],
    [{ per_halaman: '101' }, 'per_halaman'],
    [{ per_halaman: '1.5' }, 'per_halaman'],
    [{ unit: 'trin' }, 'unit'],
    [{ unit: 'TRIN,' }, 'unit'],
    [{ unit: Array.from({ length: 101 }, (_, index) => `U${index}`).join(',') }, 'unit'],
    [{ unit: ['TRIN', 'TMS'] }, 'unit'],
    [{ unit: '' }, 'unit'],
    [{ tahun: '20x4' }, 'tahun'],
    [{ tahun_dari: '1' }, 'tahun_dari'],
    [{ tahun_sampai: '20266' }, 'tahun_sampai'],
    [{ jenis: 'journal_article' }, 'jenis'],
    [{ jenis: 'JOURNAL' }, 'jenis'],
    [{ jenis: 'buku,' }, 'jenis'],
    [{ diubah_sejak: 'kemarin' }, 'diubah_sejak'],
    [{ diubah_sejak: '2026-01-01' }, 'diubah_sejak'],
    [{ diubah_sejak: '2026-01-01T00:00:00' }, 'diubah_sejak'],
    [{ diubah_sejak: '2026-02-30T00:00:00Z' }, 'diubah_sejak'],
    [{ diubah_sejak: '2026-01-01T24:00:00Z' }, 'diubah_sejak'],
    [{ diubah_sejak: '2026-01-01T10:00:00+0700' }, 'diubah_sejak'],
    [{ jenis: `buku,${'x'.repeat(512)}` }, 'jenis'],
  ])('menolak %j', (raw, parameter) => {
    expect(parseError(raw).parameter).toBe(parameter);
  });

  it('parameter diulang ditolak dengan pesan tersendiri', () => {
    expect(parseError({ halaman: ['1', '2'] }).message).toContain('tidak boleh diulang');
  });

  it('nama parameter tak dikenal dipotong 64 karakter', () => {
    expect(parseError({ ['p'.repeat(200)]: '1' }).parameter).toBe('p'.repeat(64));
  });
});

describe('queryVendor', () => {
  it('menghitung total dan halaman tanpa filter; halaman terakhir boleh tidak penuh', () => {
    const first = queryVendor(publications, parseVendorQuery({}));
    expect(first).toMatchObject({
      halaman: 1,
      per_halaman: 20,
      total_data: 5_000,
      total_halaman: 250,
    });
    expect(first.data.map((item) => item.id_publikasi)).toEqual(
      publications.slice(0, 20).map((publication) => publication.id),
    );
    const last = queryVendor(publications, parseVendorQuery({ per_halaman: '30', halaman: '167' }));
    expect(last.total_halaman).toBe(167);
    expect(last.data).toHaveLength(5_000 - 166 * 30);
  });

  it('menelusuri semua halaman berurut ID menaik tanpa duplikat', () => {
    const seen: string[] = [];
    for (let page = 1; page <= 50; page += 1) {
      const result = queryVendor(
        publications,
        parseVendorQuery({ per_halaman: '100', halaman: String(page) }),
      );
      seen.push(...result.data.map((item) => item.id_publikasi));
    }
    expect(seen).toEqual(publications.map((publication) => publication.id));
  });

  it('halaman di luar jangkauan berisi data kosong dengan total tetap', () => {
    expect(queryVendor(publications, parseVendorQuery({ halaman: '251' }))).toEqual({
      data: [],
      halaman: 251,
      per_halaman: 20,
      total_data: 5_000,
      total_halaman: 250,
    });
  });

  it('filter unit beririsan dengan unit publikasi', () => {
    const units = ['TRIN', 'TMS'];
    const expected = publications.filter((p) => p.units.some((unit) => units.includes(unit)));
    const result = queryVendor(
      publications,
      parseVendorQuery({ unit: 'TRIN,TMS', per_halaman: '100' }),
    );
    expect(result.total_data).toBe(expected.length);
    expect(result.total_halaman).toBe(Math.ceil(expected.length / 100));
    for (const item of result.data) {
      expect(item.unit.some((unit) => units.includes(unit))).toBe(true);
    }
  });

  it('rentang tahun inklusif dan tahun tunggal', () => {
    const range = queryVendor(
      publications,
      parseVendorQuery({ tahun_dari: '2020', tahun_sampai: '2021', per_halaman: '100' }),
    );
    expect(range.total_data).toBe(
      publications.filter((p) => p.year >= 2020 && p.year <= 2021).length,
    );
    expect(range.data.every((item) => item.tahun >= 2020 && item.tahun <= 2021)).toBe(true);
    const exact = queryVendor(publications, parseVendorQuery({ tahun: '2024' }));
    expect(exact.total_data).toBe(publications.filter((p) => p.year === 2024).length);
    expect(exact.data.every((item) => item.tahun === 2024)).toBe(true);
  });

  it('daftar jenis memakai kode vendor', () => {
    const result = queryVendor(
      publications,
      parseVendorQuery({ jenis: 'buku,paten', per_halaman: '100' }),
    );
    expect(result.total_data).toBe(
      publications.filter((p) => p.type === 'BOOK' || p.type === 'PATENT').length,
    );
    expect(result.total_data).toBeGreaterThan(0);
    expect(result.data.every((item) => ['buku', 'paten'].includes(item.jenis))).toBe(true);
  });

  it('diubah_sejak dengan offset setara dengan UTC dan inklusif', () => {
    const since = Date.UTC(2026, 0, 1);
    const withOffset = queryVendor(
      publications,
      parseVendorQuery({ diubah_sejak: '2026-01-01T07:00:00+07:00', per_halaman: '100' }),
    );
    const withZ = queryVendor(
      publications,
      parseVendorQuery({ diubah_sejak: '2026-01-01T00:00:00Z', per_halaman: '100' }),
    );
    expect(withOffset).toEqual(withZ);
    expect(withOffset.total_data).toBe(
      publications.filter((p) => Date.parse(p.updated_at) >= since).length,
    );
    const boundary = publications[0];
    if (!boundary) throw new Error('Dataset kosong.');
    const inclusive = queryVendor(
      [boundary],
      parseVendorQuery({ diubah_sejak: boundary.updated_at }),
    );
    expect(inclusive.total_data).toBe(1);
  });
});

describe('pemetaan item vendor', () => {
  it('memetakan semua field ke nama berbahasa Indonesia', () => {
    expect(toVendorPublication(samplePublication())).toEqual({
      id_publikasi: 'P000042',
      judul: 'Analisis Sistem Kendali PID',
      jenis: 'bab_buku',
      tahun: 2026,
      nama_terbitan: null,
      doi: null,
      tautan: 'https://example.org/publikasi/P000042',
      pengindeks: [],
      penulis: [
        { nama: 'Dewi Lestari', nidn: '9900000001', internal: true },
        { nama: 'A. Hakim', nidn: null, internal: false },
      ],
      unit: ['TMS', 'TRIN'],
      diubah_pada: '2026-11-30T15:15:00+07:00',
    });
  });

  it.each([
    ['JOURNAL', 'artikel_jurnal'],
    ['PROCEEDING', 'prosiding'],
    ['BOOK', 'buku'],
    ['BOOK_CHAPTER', 'bab_buku'],
    ['PATENT', 'paten'],
    ['OTHER', 'lainnya'],
  ] as const)('jenis %s menjadi %s', (type, expected) => {
    expect(toVendorPublication(samplePublication({ type })).jenis).toBe(expected);
  });

  it('NIDN mengikuti format simpeg-mock', () => {
    expect(lecturerNidn('SYN-L0001')).toBe('9900000001');
    expect(lecturerNidn('SYN-L0400')).toBe('9900000400');
    expect(() => lecturerNidn('L0001')).toThrow('tidak dikenal');
  });

  it('diubah_pada berpindah hari saat melewati tengah malam WIB', () => {
    expect(toWibDateTime('2026-11-30T20:00:00Z')).toBe('2026-12-01T03:00:00+07:00');
    expect(toWibDateTime('2025-12-31T17:00:00Z')).toBe('2026-01-01T00:00:00+07:00');
  });

  it('setiap item dataset: offset WIB eksplisit, instan sama, penulis luar tanpa NIDN', () => {
    // Pelanggaran dikumpulkan dulu: 5.000 item × beberapa `expect` terlalu lambat saat CPU sibuk.
    const items = publications.map(toVendorPublication);
    const violations = items.flatMap((item, index) => {
      const source = publications[index];
      const problems: string[] = [];
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/.test(item.diubah_pada)) {
        problems.push(`${item.id_publikasi}: format diubah_pada`);
      }
      if (Date.parse(item.diubah_pada) !== Date.parse(source?.updated_at ?? '')) {
        problems.push(`${item.id_publikasi}: instan diubah_pada`);
      }
      for (const author of item.penulis) {
        const nidnValid = author.nidn === null || /^99\d{8}$/.test(author.nidn);
        if (author.internal !== (author.nidn !== null) || !nidnValid) {
          problems.push(`${item.id_publikasi}: penulis ${author.nama}`);
        }
      }
      return problems;
    });
    expect(violations).toEqual([]);
    expect(items.some((item) => item.penulis.some((author) => !author.internal))).toBe(true);
  });
});

describe('apiKeyMatches', () => {
  const key = 'kunci-vendor-uji-0123456789';

  it('hanya kunci yang persis sama yang cocok', () => {
    expect(apiKeyMatches(key, key)).toBe(true);
    expect(apiKeyMatches(undefined, key)).toBe(false);
    expect(apiKeyMatches('', key)).toBe(false);
    expect(apiKeyMatches(key.slice(0, -1), key)).toBe(false);
    expect(apiKeyMatches(`${key}x`, key)).toBe(false);
    expect(apiKeyMatches(key.toUpperCase(), key)).toBe(false);
  });
});

describe('TokenBucket', () => {
  function bucketWithClock(rate: number): { bucket: TokenBucket; advance: (ms: number) => void } {
    let now = 1_000;
    const bucket = new TokenBucket(rate, rate, () => now);
    return {
      bucket,
      advance: (ms) => {
        now += ms;
      },
    };
  }

  it('semburan rate+1 request: yang terakhir ditolak', () => {
    const { bucket } = bucketWithClock(5);
    const results = Array.from({ length: 6 }, () => bucket.tryTake());
    expect(results).toEqual([true, true, true, true, true, false]);
  });

  it('terisi penuh lagi setelah satu detik, tetapi tidak melebihi kapasitas', () => {
    const { bucket, advance } = bucketWithClock(5);
    for (let index = 0; index < 5; index += 1) bucket.tryTake();
    advance(1_000);
    expect(Array.from({ length: 6 }, () => bucket.tryTake())).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    advance(60_000);
    expect(Array.from({ length: 6 }, () => bucket.tryTake()).filter(Boolean)).toHaveLength(5);
  });

  it('isi ulang sebagian sebanding dengan waktu', () => {
    const { bucket, advance } = bucketWithClock(5);
    for (let index = 0; index < 5; index += 1) bucket.tryTake();
    advance(199);
    expect(bucket.tryTake()).toBe(false);
    advance(1);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
  });

  it('jam mundur tidak mengurangi atau menambah token', () => {
    const { bucket, advance } = bucketWithClock(2);
    expect(bucket.tryTake()).toBe(true);
    advance(-5_000);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
  });
});

describe('pickLatency', () => {
  const settings = { minMs: 20, maxMs: 400, spikePercent: 5 };

  it('tanpa lonjakan tetap dalam [min, max]', () => {
    expect(pickLatency(() => 0.5, settings)).toBe(20 + Math.floor(0.5 * 381));
    expect(pickLatency(() => 0.999_999, { ...settings, spikePercent: 0 })).toBe(400);
  });

  it('lonjakan menambah 1.000–2.500 ms', () => {
    expect(pickLatency(() => 0, settings)).toBe(20 + LATENCY_SPIKE_MIN_MS);
    expect(pickLatency(() => 0.999_999, { ...settings, spikePercent: 100 })).toBe(
      400 + LATENCY_SPIKE_MAX_MS,
    );
  });

  it('semua nol berarti tanpa jeda', () => {
    expect(pickLatency(Math.random, { minMs: 0, maxMs: 0, spikePercent: 0 })).toBe(0);
  });
});
