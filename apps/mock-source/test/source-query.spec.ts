import { describe, expect, it } from 'vitest';
import { generateDataset } from '../src/dataset.js';
import { parseSourceQuery, querySource, SourceQueryError } from '../src/source-query.js';

const { publications } = generateDataset(20_261_207);

function parseError(raw: Record<string, unknown>): SourceQueryError {
  try {
    parseSourceQuery(raw);
  } catch (error) {
    if (error instanceof SourceQueryError) return error;
    throw error;
  }
  throw new Error('parseSourceQuery seharusnya menolak kueri ini.');
}

describe('parseSourceQuery', () => {
  it('memakai limit bawaan 50 tanpa parameter', () => {
    expect(parseSourceQuery({})).toEqual({ limit: 50 });
  });

  it('mengurai semua parameter yang dikenal', () => {
    const query = parseSourceQuery({
      units: 'TRIN,TMS',
      years: '2024,2025',
      year_min: '2020',
      year_max: '2026',
      type: 'JOURNAL',
      updated_since: '2025-01-01T00:00:00Z',
      after: 'P000010',
      limit: '200',
    });
    expect(query.units).toEqual(new Set(['TRIN', 'TMS']));
    expect(query.years).toEqual(new Set([2024, 2025]));
    expect(query).toMatchObject({
      yearMin: 2020,
      yearMax: 2026,
      type: 'JOURNAL',
      after: 'P000010',
      limit: 200,
    });
    expect(query.updatedSince).toBe(Date.UTC(2025, 0, 1));
  });

  it.each([
    [{ foo: '1' }, 'foo'],
    [{ units: 'trin' }, 'units'],
    [{ years: '20x4' }, 'years'],
    [{ year_min: '1' }, 'year_min'],
    [{ type: 'journal_article' }, 'type'],
    [{ updated_since: 'kemarin' }, 'updated_since'],
    [{ after: 'pub_x' }, 'after'],
    [{ limit: '0' }, 'limit'],
    [{ limit: '201' }, 'limit'],
    [{ units: ['TRIN', 'TMS'] }, 'units'],
    [{ units: '' }, 'units'],
  ])('menolak %j', (raw, parameter) => {
    expect(parseError(raw).parameter).toBe(parameter);
  });
});

describe('querySource', () => {
  it('menelusuri semua halaman tanpa duplikat sampai next_after null', () => {
    const seen: string[] = [];
    let after: string | undefined;
    for (let page = 0; page < 30; page += 1) {
      const result = querySource(
        publications,
        parseSourceQuery({ limit: '200', ...(after ? { after } : {}) }),
      );
      seen.push(...result.items.map((item) => item.id));
      if (result.next_after === null) break;
      after = result.next_after;
    }
    expect(seen).toHaveLength(publications.length);
    expect(new Set(seen).size).toBe(publications.length);
  });

  it('menerapkan filter unit (beririsan), tahun, jenis, dan updated_since', () => {
    const result = querySource(
      publications,
      parseSourceQuery({
        units: 'TRIN',
        years: '2025,2026',
        type: 'JOURNAL',
        updated_since: '2026-01-01T00:00:00Z',
        limit: '200',
      }),
    );
    expect(result.items.length).toBeGreaterThan(0);
    for (const item of result.items) {
      expect(item.units).toContain('TRIN');
      expect([2025, 2026]).toContain(item.year);
      expect(item.type).toBe('JOURNAL');
      expect(Date.parse(item.updated_at)).toBeGreaterThanOrEqual(Date.UTC(2026, 0, 1));
    }
  });

  it('menerapkan rentang tahun inklusif', () => {
    const result = querySource(
      publications,
      parseSourceQuery({ year_min: '2020', year_max: '2021', limit: '200' }),
    );
    expect(result.items.every((item) => item.year >= 2020 && item.year <= 2021)).toBe(true);
  });

  it('next_after null bila tidak ada lagi record yang cocok', () => {
    const last = publications[publications.length - 1];
    expect(querySource(publications, parseSourceQuery({ after: last?.id }))).toEqual({
      items: [],
      next_after: null,
    });
  });
});
