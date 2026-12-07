import { describe, expect, it } from 'vitest';
import {
  ConstraintError,
  intersectConstraints,
  recordSatisfies,
  type Constraint,
} from '../src/index.js';

const grantTrin: Constraint[] = [
  { attribute: 'organization_ids', op: 'in', value: ['TRIN', 'TMS'] },
];

describe('intersectConstraints', () => {
  it('tanpa filter client memakai batas grant apa adanya', () => {
    expect(intersectConstraints([], grantTrin)).toEqual({
      empty: false,
      bounds: { organization_ids: { values: ['TRIN', 'TMS'] } },
    });
  });

  it('parameter client tidak dapat melonggarkan batas grant', () => {
    const client: Constraint[] = [
      { attribute: 'organization_ids', op: 'in', value: ['TRIN', 'TPL'] },
    ];
    expect(intersectConstraints(client, grantTrin)).toEqual({
      empty: false,
      bounds: { organization_ids: { values: ['TRIN'] } },
    });
  });

  it('irisan kosong ditandai empty (NT-03: organization_id=TMS pada grant TRIN)', () => {
    const client: Constraint[] = [{ attribute: 'organization_ids', op: 'in', value: ['TPL'] }];
    expect(intersectConstraints(client, grantTrin)).toEqual({ empty: true });
  });

  it('menggabungkan rentang dengan AND', () => {
    const grantYears: Constraint[] = [
      { attribute: 'publication_year', op: 'gte', value: 2015 },
      { attribute: 'publication_year', op: 'lte', value: 2030 },
    ];
    const client: Constraint[] = [
      { attribute: 'publication_year', op: 'gte', value: 2010 },
      { attribute: 'publication_year', op: 'lte', value: 2020 },
    ];
    expect(intersectConstraints(client, grantYears)).toEqual({
      empty: false,
      bounds: { publication_year: { min: 2015, max: 2020 } },
    });
  });

  it('rentang terbalik menghasilkan empty', () => {
    expect(
      intersectConstraints(
        [{ attribute: 'publication_year', op: 'gte', value: 2025 }],
        [{ attribute: 'publication_year', op: 'lte', value: 2020 }],
      ),
    ).toEqual({ empty: true });
  });

  it('nilai eq di luar rentang menghasilkan empty, di dalam rentang dipertahankan', () => {
    const range: Constraint[] = [{ attribute: 'publication_year', op: 'gte', value: 2020 }];
    expect(
      intersectConstraints([{ attribute: 'publication_year', op: 'eq', value: 2019 }], range),
    ).toEqual({
      empty: true,
    });
    expect(
      intersectConstraints([{ attribute: 'publication_year', op: 'eq', value: 2021 }], range),
    ).toEqual({
      empty: false,
      bounds: { publication_year: { values: [2021], min: 2020 } },
    });
  });

  it('memilih batas paling ketat dari beberapa gte dan lte', () => {
    expect(
      intersectConstraints([
        { attribute: 'publication_year', op: 'gte', value: 2010 },
        { attribute: 'publication_year', op: 'gte', value: 2018 },
        { attribute: 'publication_year', op: 'gte', value: 2012 },
        { attribute: 'publication_year', op: 'lte', value: 2030 },
        { attribute: 'publication_year', op: 'lte', value: 2024 },
        { attribute: 'publication_year', op: 'lte', value: 2026 },
      ]),
    ).toEqual({ empty: false, bounds: { publication_year: { min: 2018, max: 2024 } } });
  });

  it('menolak operand yang tidak sesuai operator', () => {
    expect(() => intersectConstraints([{ attribute: 'a', op: 'in', value: 'TRIN' }])).toThrow(
      ConstraintError,
    );
    expect(() => intersectConstraints([{ attribute: 'a', op: 'eq', value: ['TRIN'] }])).toThrow(
      ConstraintError,
    );
    expect(() =>
      intersectConstraints([
        { attribute: 'a', op: 'gte', value: 1 },
        { attribute: 'a', op: 'lte', value: 'x' },
      ]),
    ).toThrow(ConstraintError);
  });
});

describe('recordSatisfies', () => {
  const record = {
    organization_ids: ['TRIN', 'TPL'],
    publication_year: 2024,
    publication_type: 'book',
  };

  it('atribut larik cocok bila beririsan dengan in', () => {
    expect(recordSatisfies(record, grantTrin)).toBe(true);
    expect(recordSatisfies({ organization_ids: ['TPL'] }, grantTrin)).toBe(false);
  });

  it('atribut larik dengan eq memeriksa keanggotaan', () => {
    expect(
      recordSatisfies(record, [{ attribute: 'organization_ids', op: 'eq', value: 'TPL' }]),
    ).toBe(true);
    expect(
      recordSatisfies(record, [{ attribute: 'organization_ids', op: 'eq', value: 'TMS' }]),
    ).toBe(false);
  });

  it('rentang pada atribut larik ditolak secara aman', () => {
    expect(
      recordSatisfies(record, [{ attribute: 'organization_ids', op: 'gte', value: 'A' }]),
    ).toBe(false);
    expect(
      recordSatisfies(record, [{ attribute: 'organization_ids', op: 'lte', value: 'Z' }]),
    ).toBe(false);
  });

  it('atribut skalar mendukung eq, in, gte, dan lte', () => {
    expect(
      recordSatisfies(record, [{ attribute: 'publication_year', op: 'eq', value: 2024 }]),
    ).toBe(true);
    expect(
      recordSatisfies(record, [{ attribute: 'publication_year', op: 'in', value: [2023, 2024] }]),
    ).toBe(true);
    expect(
      recordSatisfies(record, [{ attribute: 'publication_year', op: 'gte', value: 2025 }]),
    ).toBe(false);
    expect(
      recordSatisfies(record, [{ attribute: 'publication_year', op: 'lte', value: 2024 }]),
    ).toBe(true);
    expect(
      recordSatisfies(record, [{ attribute: 'publication_type', op: 'eq', value: 'book' }]),
    ).toBe(true);
  });

  it('tipe nilai yang berbeda tidak pernah dianggap cocok', () => {
    expect(
      recordSatisfies(record, [{ attribute: 'publication_year', op: 'eq', value: '2024' }]),
    ).toBe(false);
    expect(
      recordSatisfies(record, [{ attribute: 'publication_year', op: 'gte', value: '2000' }]),
    ).toBe(false);
    expect(
      recordSatisfies(record, [{ attribute: 'publication_year', op: 'lte', value: '3000' }]),
    ).toBe(false);
    expect(
      recordSatisfies(record, [{ attribute: 'publication_year', op: 'in', value: ['2024'] }]),
    ).toBe(false);
  });

  it('atribut batas yang hilang, null, atau bukan skalar dianggap melanggar', () => {
    expect(recordSatisfies({}, grantTrin)).toBe(false);
    expect(recordSatisfies({ organization_ids: null }, grantTrin)).toBe(false);
    expect(
      recordSatisfies({ publication_year: { year: 2024 } }, [
        { attribute: 'publication_year', op: 'eq', value: 2024 },
      ]),
    ).toBe(false);
  });

  it('tanpa batas semua record lolos', () => {
    expect(recordSatisfies(record, [])).toBe(true);
  });
});
