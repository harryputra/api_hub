import { describe, expect, it } from 'vitest';
import {
  parseListPublicationsQuery,
  publicationRecordSchema,
  type ListPublicationsQuery,
  type QueryParseResult,
} from '../src/index.js';

const NOW = new Date('2026-12-08T00:00:00Z');

function expectOk(result: QueryParseResult<ListPublicationsQuery>): ListPublicationsQuery {
  if (!result.ok) throw new Error(`diharapkan valid, didapat ${result.code} ${result.parameter}`);
  return result.value;
}

function expectError(
  result: QueryParseResult<ListPublicationsQuery>,
  code: 'UNKNOWN_PARAMETER' | 'INVALID_PARAMETER',
  parameter: string,
): void {
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.code).toBe(code);
    expect(result.parameter).toBe(parameter);
  }
}

describe('parseListPublicationsQuery', () => {
  it('memakai page_size bawaan 20 tanpa parameter', () => {
    expect(expectOk(parseListPublicationsQuery({}, NOW))).toEqual({ pageSize: 20 });
  });

  it('mengurai semua parameter yang sah', () => {
    const value = expectOk(
      parseListPublicationsQuery(
        {
          organization_id: 'TRIN,TMS,TRIN',
          year_from: '2020',
          year_to: '2026',
          type: 'journal_article',
          updated_since: '2026-01-01T00:00:00Z',
          fields: 'publication_id,title,title',
          cursor: 'eyJ2IjoxfQ.abc_-',
          page_size: '100',
        },
        NOW,
      ),
    );
    expect(value).toEqual({
      organizationIds: ['TRIN', 'TMS'],
      yearFrom: 2020,
      yearTo: 2026,
      type: 'journal_article',
      updatedSince: '2026-01-01T00:00:00.000Z',
      fields: ['publication_id', 'title'],
      cursor: 'eyJ2IjoxfQ.abc_-',
      pageSize: 100,
    });
  });

  it('menolak parameter tak dikenal (NT-07)', () => {
    expectError(parseListPublicationsQuery({ limit: '10' }, NOW), 'UNKNOWN_PARAMETER', 'limit');
  });

  it('menolak parameter yang diulang', () => {
    expectError(
      parseListPublicationsQuery({ type: ['book', 'patent'] }, NOW),
      'INVALID_PARAMETER',
      'type',
    );
  });

  it.each([
    ['page_size', '101'],
    ['page_size', '0'],
    ['page_size', '1e2'],
    ['page_size', '-5'],
    ['year_from', '1949'],
    ['year_to', '2101'],
    ['year_from', '20a0'],
    ['type', 'thesis'],
    ['organization_id', 'trin'],
    ['organization_id', 'T'],
    ['fields', 'publication_id,password'],
    ['fields', 'Title'],
    ['cursor', 'tanpa-titik'],
    ['updated_since', '2026-01-01'],
    ['updated_since', '2026-01-01T00:00:00+07:00'],
    ['page_size', ''],
  ])('menolak %s=%s dengan INVALID_PARAMETER (NT-07)', (name, value) => {
    expectError(parseListPublicationsQuery({ [name]: value }, NOW), 'INVALID_PARAMETER', name);
  });

  it('menolak year_from > year_to (NT-07)', () => {
    expectError(
      parseListPublicationsQuery({ year_from: '2026', year_to: '2020' }, NOW),
      'INVALID_PARAMETER',
      'year_from',
    );
  });

  it('menolak updated_since di masa depan', () => {
    expectError(
      parseListPublicationsQuery({ updated_since: '2027-01-01T00:00:00Z' }, NOW),
      'INVALID_PARAMETER',
      'updated_since',
    );
  });

  it('menolak string terlalu panjang (NT-07)', () => {
    const codes = Array.from({ length: 21 }, (_, index) => `ORG${index}`).join(',');
    expectError(
      parseListPublicationsQuery({ organization_id: codes }, NOW),
      'INVALID_PARAMETER',
      'organization_id',
    );
    expectError(
      parseListPublicationsQuery({ cursor: `${'a'.repeat(600)}.b` }, NOW),
      'INVALID_PARAMETER',
      'cursor',
    );
    const fields = Array.from({ length: 31 }, () => 'title').join(',');
    expectError(parseListPublicationsQuery({ fields }, NOW), 'INVALID_PARAMETER', 'fields');
  });

  it('memotong nama parameter tak dikenal yang sangat panjang', () => {
    const result = parseListPublicationsQuery({ ['x'.repeat(500)]: '1' }, NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.parameter).toHaveLength(64);
  });
});

describe('publicationRecordSchema', () => {
  const valid = {
    publication_id: 'pub_abcdefghijklmnopqrst',
    title: 'Optimasi Parameter Pemesinan',
    publication_type: 'journal_article',
    publication_year: 2026,
    venue_name: null,
    doi: null,
    url: null,
    indexing: ['SINTA-2'],
    authors: [{ display_name: 'Penulis Luar', lecturer_id: null, is_internal: false }],
    organization_ids: ['TRIN'],
    updated_at: '2026-11-30T08:15:00Z',
  };

  it('menerima record kanonik yang sah', () => {
    expect(publicationRecordSchema.safeParse(valid).success).toBe(true);
  });

  it('menolak field yang tidak ada di model kanonik', () => {
    expect(publicationRecordSchema.safeParse({ ...valid, nidn: '0012345678' }).success).toBe(false);
  });

  it('menolak record tanpa atribut batas', () => {
    const { organization_ids: _omitted, ...withoutConstraint } = valid;
    expect(publicationRecordSchema.safeParse(withoutConstraint).success).toBe(false);
  });

  it('menolak identifier yang bukan pseudonim', () => {
    expect(
      publicationRecordSchema.safeParse({ ...valid, publication_id: 'PUB-000123' }).success,
    ).toBe(false);
  });
});
