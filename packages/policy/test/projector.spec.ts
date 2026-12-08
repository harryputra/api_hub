import { describe, expect, it } from 'vitest';
import { projectRecord, resolveProjection } from '../src/index.js';

const catalog = ['publication_id', 'title', 'authors', 'organization_ids', 'updated_at'];

describe('resolveProjection', () => {
  it('tanpa fields mengembalikan irisan katalog dan entitlement menurut urutan katalog', () => {
    expect(resolveProjection(catalog, ['title', 'publication_id'])).toEqual({
      ok: true,
      fields: ['publication_id', 'title'],
    });
  });

  it('field di entitlement yang tidak ada di katalog tidak pernah lolos (NT-04)', () => {
    expect(resolveProjection(catalog, ['title', 'nidn'])).toEqual({ ok: true, fields: ['title'] });
  });

  it('fields di luar entitlement ditolak (NT-04 FIELD_NOT_ENTITLED)', () => {
    expect(resolveProjection(catalog, ['title'], ['title', 'authors'])).toEqual({
      ok: false,
      notEntitled: ['authors'],
    });
  });

  it('fields yang sah dipersempit menurut urutan katalog', () => {
    expect(resolveProjection(catalog, catalog, ['updated_at', 'publication_id'])).toEqual({
      ok: true,
      fields: ['publication_id', 'updated_at'],
    });
  });
});

describe('projectRecord', () => {
  it('hanya meloloskan field yang diizinkan, termasuk bila sumber mengirim field baru', () => {
    const fromSource = {
      publication_id: 'pub_abcdefghijklmnopqrst',
      title: 'Judul',
      organization_ids: ['TRIN'],
      nidn: '0012345678',
    };
    expect(projectRecord(fromSource, ['publication_id', 'title'])).toEqual({
      publication_id: 'pub_abcdefghijklmnopqrst',
      title: 'Judul',
    });
  });

  it('tidak menambahkan field yang tidak ada di record', () => {
    expect(projectRecord({ title: 'x' }, ['title', 'doi'])).toEqual({ title: 'x' });
  });

  it('tidak terpengaruh properti prototipe', () => {
    const record = Object.create({ secret: 'bocor' }) as Record<string, unknown>;
    record['title'] = 'x';
    expect(projectRecord(record, ['title', 'secret'])).toEqual({ title: 'x' });
  });
});
