import { SYNTHETIC_ORGANIZATION_UNITS } from '@apihub/contracts';
import { describe, expect, it } from 'vitest';
import { DATASET_SIZE, generateDataset } from '../src/dataset.js';

describe('generateDataset', () => {
  const dataset = generateDataset(20_261_207);

  it('sama persis untuk benih yang sama dan berbeda untuk benih lain', () => {
    expect(generateDataset(20_261_207)).toEqual(dataset);
    expect(generateDataset(7).publications[0]).not.toEqual(dataset.publications[0]);
  });

  it('menghasilkan 5.000 publikasi dan 400 dosen dari 12 unit sintetis', () => {
    expect(dataset.publications).toHaveLength(DATASET_SIZE.publications);
    expect(dataset.lecturers).toHaveLength(DATASET_SIZE.lecturers);
    const units = new Set(dataset.lecturers.map((lecturer) => lecturer.unit));
    expect([...units].sort()).toEqual(SYNTHETIC_ORGANIZATION_UNITS.map((unit) => unit.code).sort());
  });

  it('terurut menaik dengan ID alami unik', () => {
    const ids = dataset.publications.map((publication) => publication.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
  });

  it('memuat kasus tepi: penulis luar, lintas unit, field kosong, penulis banyak', () => {
    const { publications } = dataset;
    expect(publications.some((p) => p.authors.some((author) => author.lecturer_id === null))).toBe(
      true,
    );
    expect(publications.some((p) => p.units.length > 1)).toBe(true);
    expect(publications.some((p) => p.venue === null)).toBe(true);
    expect(publications.some((p) => p.doi === null)).toBe(true);
    expect(publications.some((p) => p.url === null)).toBe(true);
    expect(publications.some((p) => p.indexing.length === 0)).toBe(true);
    expect(publications.some((p) => p.authors.length >= 8)).toBe(true);
  });

  it('setiap publikasi punya unit dan updated_at tidak sebelum tahun terbit', () => {
    // Satu `expect` atas daftar pelanggaran: 25.000 `expect` melewati batas 5 detik saat CPU sibuk.
    const violations = dataset.publications
      .filter(
        (publication) =>
          publication.units.length === 0 ||
          publication.year < 2015 ||
          publication.year > 2026 ||
          !(Date.parse(publication.updated_at) >= Date.UTC(publication.year, 0, 1)) ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(publication.updated_at),
      )
      .map((publication) => publication.id);
    expect(violations).toEqual([]);
  });
});
