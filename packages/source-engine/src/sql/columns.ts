import type { FieldType, SqlResourceDescriptor } from '@apihub/source-descriptor';
import type { ColumnKind } from '../values.js';

export interface ColumnInfo {
  readonly kind: ColumnKind;
  /** Tipe menurut katalog sumber, untuk pesan galat dan pemeriksa drift. */
  readonly dataType: string;
  readonly nullable: boolean;
}

const POSTGRES_KINDS: Readonly<Record<string, ColumnKind>> = {
  smallint: 'integer',
  integer: 'integer',
  bigint: 'integer',
  numeric: 'decimal',
  real: 'float',
  'double precision': 'float',
  boolean: 'boolean',
  date: 'date',
  'timestamp without time zone': 'datetime_naive',
  'timestamp with time zone': 'datetime_tz',
  character: 'text',
  'character varying': 'text',
  text: 'text',
};

const MYSQL_KINDS: Readonly<Record<string, ColumnKind>> = {
  tinyint: 'integer',
  smallint: 'integer',
  mediumint: 'integer',
  int: 'integer',
  integer: 'integer',
  bigint: 'integer',
  decimal: 'decimal',
  float: 'float',
  double: 'float',
  date: 'date',
  datetime: 'datetime_naive',
  // TIMESTAMP dikonversi MySQL ke zona sesi; driver memastikan zona sesi = zona koneksi.
  timestamp: 'datetime_naive',
  char: 'text',
  varchar: 'text',
  tinytext: 'text',
  text: 'text',
  mediumtext: 'text',
  longtext: 'text',
  enum: 'text',
};

/** `data_type` `information_schema.columns` PostgreSQL ke jenis kolom mesin. */
export function postgresColumnKind(dataType: string): ColumnKind {
  return POSTGRES_KINDS[dataType.toLowerCase()] ?? 'other';
}

/** `DATA_TYPE` `information_schema.COLUMNS` MySQL ke jenis kolom mesin. */
export function mysqlColumnKind(dataType: string): ColumnKind {
  return MYSQL_KINDS[dataType.toLowerCase()] ?? 'other';
}

const COMPATIBLE: Readonly<Record<FieldType, ReadonlySet<ColumnKind>>> = {
  string: new Set(['text', 'integer']),
  integer: new Set(['integer', 'decimal']),
  number: new Set(['integer', 'decimal', 'float']),
  boolean: new Set(['boolean', 'integer']),
  // Sistem lama kadang menyimpan tanggal di kolom teks; isinya divalidasi per record.
  date: new Set(['date', 'text']),
  datetime: new Set(['datetime_naive', 'datetime_tz', 'text']),
  enum: new Set(['text', 'integer']),
  'string[]': new Set(),
  'object[]': new Set(),
};

/**
 * Mencocokkan deskriptor dengan kolom relasi sumber (ADR-015 §5 butir 1). Daftar kosong berarti
 * cocok. Kolom hilang (P-2), tipe berubah (P-3), atau relasi hilang (P-4) menghasilkan masalah.
 */
export function columnProblems(
  descriptor: SqlResourceDescriptor,
  columns: ReadonlyMap<string, ColumnInfo>,
): string[] {
  const relation = `${descriptor.source.schema ? `${descriptor.source.schema}.` : ''}${descriptor.source.relation}`;
  if (columns.size === 0) return [`Relasi ${relation} tidak ditemukan atau tidak dapat dibaca.`];
  const problems: string[] = [];
  for (const [name, field] of Object.entries(descriptor.fields)) {
    const column = columns.get(field.source);
    if (!column) {
      problems.push(`Kolom ${field.source} (field ${name}) tidak ada di ${relation}.`);
    } else if (!COMPATIBLE[field.type].has(column.kind)) {
      problems.push(
        `Kolom ${field.source} bertipe ${column.dataType}, tidak sesuai tipe ${field.type} (field ${name}).`,
      );
    }
  }
  for (const predicate of descriptor.source.where) {
    if (!columns.has(predicate.column)) {
      problems.push(`Kolom predikat tetap ${predicate.column} tidak ada di ${relation}.`);
    }
  }
  return problems;
}
