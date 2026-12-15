import { describe, expect, it } from 'vitest';
import {
  buildSelect,
  classifyMysqlError,
  classifyPostgresError,
  columnProblems,
  dialectFor,
  MYSQL_DIALECT,
  mysqlColumnKind,
  POSTGRES_DIALECT,
  postgresColumnKind,
  type ColumnInfo,
} from '../src/index.js';
import { sqlResource } from './fixtures.js';

const base = {
  relation: 'mhs',
  columns: ['nim', 'nama', 'status_mhs'],
  where: [{ column: 'is_deleted', op: 'eq' as const, value: 0 }],
  predicates: [
    { field: 'organization_id', source: 'id_prodi', values: [1, 2] },
    { field: 'intake_year', source: 'angkatan', min: 2020, max: 2024 },
    { field: 'status', source: 'status_mhs', values: ['A'] },
  ],
  keyColumns: ['nim'],
  limit: 21,
  timeoutMs: 2000,
};

describe('penyusun SELECT', () => {
  it('menyusun kueri MySQL berparameter dengan hint batas waktu', () => {
    expect(buildSelect(MYSQL_DIALECT, { ...base, after: ['2021001'] })).toEqual({
      text:
        'SELECT /*+ MAX_EXECUTION_TIME(2000) */ `nim`, `nama`, `status_mhs` FROM `mhs` ' +
        'WHERE `is_deleted` = ? AND `id_prodi` IN (?, ?) AND `angkatan` >= ? AND `angkatan` <= ? ' +
        'AND `status_mhs` = ? AND `nim` > ? ORDER BY `nim` ASC LIMIT 21',
      values: [0, 1, 2, 2020, 2024, 'A', '2021001'],
    });
  });

  it('menyusun kueri PostgreSQL dengan skema, kunci majemuk, dan predikat tetap lain', () => {
    const statement = buildSelect(POSTGRES_DIALECT, {
      ...base,
      schema: 'apihub',
      relation: 'v_dosen',
      where: [
        { column: 'aktif', op: 'eq', value: true },
        { column: 'jenis', op: 'in', value: ['dosen', 'tamu'] },
        { column: 'hapus', op: 'ne', value: 'Y' },
        { column: 'tgl', op: 'is_null' },
        { column: 'nip', op: 'is_not_null' },
      ],
      predicates: [],
      keyColumns: ['kode_unit', 'nidn'],
      after: ['TRIN', '9900000001'],
    });
    expect(statement.text).toBe(
      'SELECT "nim", "nama", "status_mhs" FROM "apihub"."v_dosen" WHERE "aktif" = $1 AND ' +
        '"jenis" IN ($2, $3) AND "hapus" <> $4 AND "tgl" IS NULL AND "nip" IS NOT NULL AND ' +
        '("kode_unit", "nidn") > ($5, $6) ORDER BY "kode_unit" ASC, "nidn" ASC LIMIT 21',
    );
    expect(statement.values).toEqual([true, 'dosen', 'tamu', 'Y', 'TRIN', '9900000001']);
    expect(MYSQL_DIALECT.booleanValue(true)).toBe(1);
    expect(dialectFor('postgresql')).toBe(POSTGRES_DIALECT);
    expect(dialectFor('mysql')).toBe(MYSQL_DIALECT);
  });

  it('menolak pengenal tidak aman dan parameter tak sah', () => {
    expect(() =>
      buildSelect(MYSQL_DIALECT, { ...base, relation: 'mhs`; DROP TABLE mhs; --' }),
    ).toThrow(/tidak aman/);
    expect(() => buildSelect(POSTGRES_DIALECT, { ...base, columns: ['nim"'] })).toThrow(
      /tidak aman/,
    );
    expect(() => buildSelect(MYSQL_DIALECT, { ...base, limit: 0 })).toThrow(/LIMIT/);
    expect(() => buildSelect(MYSQL_DIALECT, { ...base, limit: 1.5 })).toThrow(/LIMIT/);
    expect(() => buildSelect(MYSQL_DIALECT, { ...base, timeoutMs: 0 })).toThrow(/Batas waktu/);
    expect(() => buildSelect(MYSQL_DIALECT, { ...base, columns: [] })).toThrow(/kolom/);
    expect(() => buildSelect(MYSQL_DIALECT, { ...base, keyColumns: [] })).toThrow(/Kunci/);
    expect(() => buildSelect(MYSQL_DIALECT, { ...base, after: ['a', 'b'] })).toThrow(/kursor/);
    expect(() =>
      buildSelect(MYSQL_DIALECT, {
        ...base,
        predicates: [{ field: 'x', source: 'x', values: [] }],
      }),
    ).toThrow(/tanpa nilai/);
    expect(() =>
      buildSelect(MYSQL_DIALECT, { ...base, where: [{ column: 'x', op: 'in', value: 1 }] }),
    ).toThrow(/in/);
    expect(() =>
      buildSelect(MYSQL_DIALECT, { ...base, where: [{ column: 'x', op: 'eq', value: [1] }] }),
    ).toThrow(/satu nilai/);
  });

  it('tanpa predikat sama sekali tidak menulis WHERE', () => {
    expect(buildSelect(POSTGRES_DIALECT, { ...base, where: [], predicates: [] }).text).toBe(
      'SELECT "nim", "nama", "status_mhs" FROM "mhs" ORDER BY "nim" ASC LIMIT 21',
    );
  });
});

describe('kolom sumber', () => {
  it('memetakan tipe katalog ke jenis kolom', () => {
    expect(postgresColumnKind('timestamp with time zone')).toBe('datetime_tz');
    expect(postgresColumnKind('character')).toBe('text');
    expect(postgresColumnKind('jsonb')).toBe('other');
    expect(mysqlColumnKind('DATETIME')).toBe('datetime_naive');
    expect(mysqlColumnKind('tinyint')).toBe('integer');
    expect(mysqlColumnKind('geometry')).toBe('other');
  });

  it('melaporkan kolom hilang, tipe berubah, dan relasi hilang (P-2, P-3, P-4)', () => {
    const descriptor = sqlResource('students-s4');
    const ok = new Map<string, ColumnInfo>(
      [
        ['nim', 'text'],
        ['nama', 'text'],
        ['id_prodi', 'integer'],
        ['angkatan', 'integer'],
        ['status_mhs', 'text'],
        ['tgl_lulus', 'date'],
        ['updated_at', 'datetime_naive'],
        ['is_deleted', 'integer'],
      ].map(([name, kind]) => [
        name as string,
        { kind, dataType: kind, nullable: false } as ColumnInfo,
      ]),
    );
    expect(columnProblems(descriptor, ok)).toEqual([]);
    const renamed = new Map(ok);
    renamed.delete('nama');
    renamed.delete('is_deleted');
    renamed.set('angkatan', { kind: 'date', dataType: 'date', nullable: false });
    expect(columnProblems(descriptor, renamed)).toEqual([
      'Kolom nama (field name) tidak ada di mhs.',
      'Kolom angkatan bertipe date, tidak sesuai tipe integer (field intake_year).',
      'Kolom predikat tetap is_deleted tidak ada di mhs.',
    ]);
    expect(columnProblems(descriptor, new Map())).toEqual([
      'Relasi mhs tidak ditemukan atau tidak dapat dibaca.',
    ]);
  });
});

describe('klasifikasi galat driver', () => {
  it('PostgreSQL', () => {
    const kind = (error: unknown) => classifyPostgresError(error).kind;
    expect(kind({ code: '57014' })).toBe('timeout');
    expect(kind(new Error('Query read timeout'))).toBe('timeout');
    expect(kind({ code: '42703' })).toBe('schema');
    expect(kind({ code: '42501' })).toBe('schema');
    expect(kind({ code: '28P01' })).toBe('unavailable');
    expect(kind({ code: '08006' })).toBe('unavailable');
    expect(kind({ code: 'ECONNREFUSED' })).toBe('unavailable');
    expect(kind(new Error('timeout exceeded when trying to connect'))).toBe('unavailable');
    expect(kind({ code: '22012' })).toBe('error');
    const same = classifyPostgresError({ code: '57014' });
    expect(classifyPostgresError(same)).toBe(same);
  });

  it('MySQL', () => {
    const kind = (error: unknown) => classifyMysqlError(error).kind;
    expect(kind({ code: 'ER_QUERY_TIMEOUT' })).toBe('timeout');
    expect(kind({ code: 'PROTOCOL_SEQUENCE_TIMEOUT' })).toBe('timeout');
    expect(kind({ code: 'ER_BAD_FIELD_ERROR' })).toBe('schema');
    expect(kind({ code: 'ER_NO_SUCH_TABLE' })).toBe('schema');
    expect(kind({ code: 'ER_ACCESS_DENIED_ERROR' })).toBe('unavailable');
    expect(kind({ code: 'PROTOCOL_CONNECTION_LOST' })).toBe('unavailable');
    expect(kind({ code: 'ETIMEDOUT' })).toBe('unavailable');
    expect(kind(new Error('lain'))).toBe('error');
  });
});
