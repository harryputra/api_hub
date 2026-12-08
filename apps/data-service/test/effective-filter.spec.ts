import { ApiProblem } from '@apihub/contracts';
import { describe, expect, it } from 'vitest';
import { effectiveFilter, publicationClientConstraints } from '../src/query/effective-filter.js';

describe('filter efektif ADR-013', () => {
  it('mengubah filter client menjadi batasan', () => {
    expect(publicationClientConstraints({ pageSize: 20 })).toEqual([]);
    expect(
      publicationClientConstraints({
        pageSize: 20,
        organizationIds: ['TRIN'],
        yearFrom: 2020,
        yearTo: 2025,
      }),
    ).toEqual([
      { attribute: 'organization_ids', op: 'in', value: ['TRIN'] },
      { attribute: 'publication_year', op: 'gte', value: 2020 },
      { attribute: 'publication_year', op: 'lte', value: 2025 },
    ]);
  });

  it('mengiris batas grant dengan filter client', () => {
    const filter = effectiveFilter(
      [
        { attribute: 'organization_ids', op: 'in', value: ['TRIN', 'TMS'] },
        { attribute: 'publication_year', op: 'gte', value: 2022 },
      ],
      publicationClientConstraints({
        pageSize: 20,
        organizationIds: ['TMS', 'AKT'],
        yearFrom: 2020,
        yearTo: 2025,
      }),
    );
    expect(filter).toEqual({
      empty: false,
      bounds: { organization_ids: { values: ['TMS'] }, publication_year: { min: 2022, max: 2025 } },
    });
  });

  it('batas grant yang tidak dapat diiris menjadi 500, bukan diabaikan', () => {
    let caught: unknown;
    try {
      effectiveFilter(
        [{ attribute: 'publication_year', op: 'gte', value: 'dua ribu' }],
        [{ attribute: 'publication_year', op: 'lte', value: 2025 }],
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiProblem);
    expect((caught as ApiProblem).code).toBe('INTERNAL_ERROR');
  });
});
