import { ApiProblem } from '@apihub/contracts';
import type { ResourceDescriptor } from '@apihub/source-descriptor';
import { describe, expect, it } from 'vitest';
import {
  declaredOperators,
  decodeCursorState,
  encodeCursorState,
  filterParameters,
  parseResourceQuery,
  planPredicates,
  toSourceValue,
} from '../src/index.js';
import { resource } from './fixtures.js';

const students = resource('students-s4');
const lecturers = resource('lecturers-s3');
const studentParams = filterParameters(students);

function parse(raw: Record<string, unknown>, descriptor: ResourceDescriptor = students) {
  return parseResourceQuery(
    descriptor,
    descriptor === students ? studentParams : filterParameters(descriptor),
    raw,
    Object.keys(descriptor.fields),
  );
}

describe('nama parameter filter', () => {
  it('menurunkan nama dari bagian filters deskriptor', () => {
    expect(studentParams.map((parameter) => [parameter.param, parameter.op])).toEqual([
      ['status', 'eq_in'],
      ['intake_year', 'eq_in'],
      ['intake_year_from', 'gte'],
      ['intake_year_to', 'lte'],
      ['updated_since', 'gte'],
    ]);
  });

  it('menolak nama yang bentrok', () => {
    const clash = {
      ...students,
      filters: {
        ...students.filters,
        intake_year_from: { field: 'intake_year', ops: ['eq'] },
      },
    } as ResourceDescriptor;
    expect(() => filterParameters(clash)).toThrow(/bentrok/);
    const reserved = {
      ...students,
      filters: { cursor: { field: 'status', ops: ['eq'] } },
    } as ResourceDescriptor;
    expect(() => filterParameters(reserved)).toThrow(/bentrok/);
  });
});

describe('kueri endpoint deklaratif', () => {
  it('menerima filter sah sebagai batasan', () => {
    const parsed = parse({
      status: 'active,on_leave',
      intake_year: '2022',
      updated_since: '2026-01-01T00:00:00Z',
      intake_year_from: '2020',
      intake_year_to: '2024',
      fields: 'name,status',
      page_size: '50',
      cursor: 'abc.def',
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        constraints: [
          { attribute: 'status', op: 'in', value: ['active', 'on_leave'] },
          { attribute: 'intake_year', op: 'eq', value: 2022 },
          { attribute: 'intake_year', op: 'gte', value: 2020 },
          { attribute: 'intake_year', op: 'lte', value: 2024 },
          { attribute: 'updated_at', op: 'gte', value: '2026-01-01T00:00:00Z' },
        ],
        fields: ['name', 'status'],
        cursor: 'abc.def',
        pageSize: 50,
      },
    });
    expect(parse({})).toEqual({ ok: true, value: { constraints: [], pageSize: 20 } });
  });

  it('menolak parameter berbahaya atau salah (K-1)', () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [{ nik: '123' }, 'UNKNOWN_PARAMETER', 'nik'],
      [{ status: ['active', 'graduated'] }, 'INVALID_PARAMETER', 'status'],
      [{ status: '' }, 'INVALID_PARAMETER', 'status'],
      [{ status: 'A' }, 'INVALID_PARAMETER', 'status'],
      [{ status: "active' OR '1'='1" }, 'INVALID_PARAMETER', 'status'],
      [{ intake_year: '2022 OR 1=1' }, 'INVALID_PARAMETER', 'intake_year'],
      [{ intake_year: '2020,2021' }, 'INVALID_PARAMETER', 'intake_year'],
      [
        { status: Array.from({ length: 51 }, (_, i) => `v${i}`).join(',') },
        'INVALID_PARAMETER',
        'status',
      ],
      [{ status: 'x'.repeat(2049) }, 'INVALID_PARAMETER', 'status'],
      [
        { intake_year_from: '2024', intake_year_to: '2020' },
        'INVALID_PARAMETER',
        'intake_year_from',
      ],
      [{ updated_since: '2026-01-01' }, 'INVALID_PARAMETER', 'updated_since'],
      [{ fields: 'name,nik' }, 'INVALID_PARAMETER', 'fields'],
      [
        { fields: Array.from({ length: 20 }, () => 'name').join(',') },
        'INVALID_PARAMETER',
        'fields',
      ],
      [{ cursor: 'tanpa-titik' }, 'INVALID_PARAMETER', 'cursor'],
      [{ page_size: '0' }, 'INVALID_PARAMETER', 'page_size'],
      [{ page_size: '101' }, 'INVALID_PARAMETER', 'page_size'],
    ];
    for (const [raw, code, parameter] of cases) {
      const parsed = parse(raw);
      expect(parsed.ok, JSON.stringify(raw).slice(0, 80)).toBe(false);
      if (!parsed.ok) {
        expect(parsed.code).toBe(code);
        expect(parsed.parameter).toBe(parameter);
        expect(parsed.detail).not.toContain('OR');
      }
    }
  });

  it('memakai filter boolean sebagai teks kanonik', () => {
    expect(parse({ is_active: 'true' }, lecturers)).toEqual({
      ok: true,
      value: { constraints: [{ attribute: 'is_active', op: 'eq', value: 'true' }], pageSize: 20 },
    });
  });
});

describe('rencana predikat', () => {
  const operators = declaredOperators(students);
  const convert = (field: Parameters<typeof toSourceValue>[0], value: string | number) =>
    toSourceValue(field, value, {
      kind: 'sql',
      dialect: 'mysql',
      column: field.source === 'id_prodi' ? 'integer' : 'text',
      timeZone: 'Asia/Jakarta',
    });

  it('menerjemahkan batas dan filter ke nilai sumber', () => {
    const plan = planPredicates(
      students,
      operators,
      {
        organization_id: { values: ['TRIN', 'TMS', 'TIDAK_ADA'] },
        intake_year: { min: 2020, max: 2024 },
        status: { values: ['active'] },
      },
      convert,
    );
    expect(plan).toEqual({
      empty: false,
      predicates: [
        { field: 'organization_id', source: 'id_prodi', values: [1, 2] },
        { field: 'intake_year', source: 'angkatan', min: 2020, max: 2024 },
        { field: 'status', source: 'status_mhs', values: ['A'] },
      ],
    });
  });

  it('mengosongkan hasil bila tidak ada nilai yang punya padanan', () => {
    expect(
      planPredicates(students, operators, { organization_id: { values: ['ZZZ'] } }, convert),
    ).toEqual({ empty: true });
  });

  it('menggagalkan batas yang tidak dapat ditegakkan', () => {
    const fail = (bounds: Parameters<typeof planPredicates>[2]) => {
      try {
        planPredicates(students, operators, bounds, convert);
      } catch (error) {
        return error instanceof ApiProblem ? error.code : 'lain';
      }
      return 'lolos';
    };
    expect(fail({ name: { values: ['x'] } })).toBe('INTERNAL_ERROR');
    expect(fail({ tidak_ada: { values: ['x'] } })).toBe('INTERNAL_ERROR');
    expect(fail({ __proto__: { values: ['x'] } } as never)).toBe('lolos');
    expect(fail({ organization_id: { min: 'TRIN' } })).toBe('INTERNAL_ERROR');
    expect(fail({ updated_at: { max: '2026-01-01T00:00:00Z' } })).toBe('INTERNAL_ERROR');
    expect(fail({ updated_at: { min: 'kemarin' } })).toBe('INTERNAL_ERROR');
    expect(fail({ status: { values: ['active', 'graduated'] } })).toBe('lolos');
    expect(fail({ intake_year: { min: '2020' } })).toBe('INTERNAL_ERROR');
  });
});

describe('status kursor', () => {
  it('berputar balik untuk setiap jenis', () => {
    const states = [
      { kind: 'key', key: ['2021001', 7] },
      { kind: 'page', page: 3, size: 20 },
      { kind: 'offset', offset: 40, size: 20 },
      { kind: 'token', token: 'abc' },
    ] as const;
    for (const state of states) {
      const text = encodeCursorState(state);
      expect(text).not.toBeNull();
      expect(decodeCursorState(text ?? '', state.kind)).toEqual(state);
    }
  });

  it('menolak status rusak, jenis lain, atau terlalu panjang', () => {
    expect(encodeCursorState({ kind: 'key', key: ['x'.repeat(300)] })).toBeNull();
    expect(decodeCursorState('{"p":1,"s":20}', 'key')).toBeNull();
    expect(decodeCursorState('bukan json', 'key')).toBeNull();
    expect(decodeCursorState('[1]', 'key')).toBeNull();
    expect(decodeCursorState('{"k":[]}', 'key')).toBeNull();
    expect(decodeCursorState('{"k":[{"a":1}]}', 'key')).toBeNull();
    expect(decodeCursorState('{"k":["a"],"x":1}', 'key')).toBeNull();
    expect(decodeCursorState('{"p":-1,"s":20}', 'page')).toBeNull();
    expect(decodeCursorState('{"p":1,"s":0}', 'page')).toBeNull();
    expect(decodeCursorState('{"o":1.5,"s":20}', 'offset')).toBeNull();
    expect(decodeCursorState('{"t":""}', 'token')).toBeNull();
  });
});
