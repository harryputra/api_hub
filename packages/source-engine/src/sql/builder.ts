import type { WherePredicate } from '@apihub/source-descriptor';
import type { SourcePredicate, SourceValue } from '../plan.js';
import type { SqlDialect } from './dialect.js';

export interface SelectSpec {
  readonly schema?: string;
  readonly relation: string;
  /** Kolom yang dipilih; tidak pernah `*`. */
  readonly columns: readonly string[];
  /** Predikat tetap deskriptor (misalnya baris terhapus lunak). */
  readonly where: readonly WherePredicate[];
  readonly predicates: readonly SourcePredicate[];
  /** Kolom kunci urut; juga urutan ORDER BY. */
  readonly keyColumns: readonly string[];
  /** Nilai kunci baris terakhir halaman sebelumnya. */
  readonly after?: readonly (string | number)[];
  /** `page_size + 1` untuk mengetahui ada halaman berikutnya. */
  readonly limit: number;
  readonly timeoutMs: number;
}

export interface SqlStatement {
  readonly text: string;
  readonly values: readonly unknown[];
}

const MAX_LIMIT = 10_001;

/**
 * Menyusun SELECT berparameter (ADR-015 §5): pengenal dari deskriptor yang dikutip, semua nilai
 * sebagai parameter, kunci urut sebagai keyset, dan LIMIT berupa bilangan bulat dari kode.
 */
export function buildSelect(dialect: SqlDialect, spec: SelectSpec): SqlStatement {
  if (spec.columns.length === 0) throw new Error('Tidak ada kolom yang dipilih.');
  if (spec.keyColumns.length === 0) throw new Error('Kunci urut wajib ada.');
  if (!Number.isSafeInteger(spec.limit) || spec.limit < 1 || spec.limit > MAX_LIMIT) {
    throw new Error('LIMIT kueri tidak sah.');
  }
  const values: unknown[] = [];
  const bind = (value: unknown): string => {
    values.push(value);
    return dialect.placeholder(values.length);
  };
  const conditions: string[] = [];

  for (const predicate of spec.where) {
    const column = dialect.quote(predicate.column);
    const normalize = (value: string | number | boolean) =>
      typeof value === 'boolean' ? dialect.booleanValue(value) : value;
    switch (predicate.op) {
      case 'is_null':
        conditions.push(`${column} IS NULL`);
        break;
      case 'is_not_null':
        conditions.push(`${column} IS NOT NULL`);
        break;
      case 'in': {
        const list = Array.isArray(predicate.value) ? predicate.value : [];
        if (list.length === 0) throw new Error('Predikat tetap in tanpa nilai.');
        conditions.push(`${column} IN (${list.map((value) => bind(normalize(value))).join(', ')})`);
        break;
      }
      case 'eq':
      case 'ne': {
        const value = predicate.value;
        if (value === undefined || Array.isArray(value)) {
          throw new Error(`Predikat tetap ${predicate.op} membutuhkan satu nilai.`);
        }
        conditions.push(
          `${column} ${predicate.op === 'eq' ? '=' : '<>'} ${bind(normalize(value))}`,
        );
        break;
      }
    }
  }

  for (const predicate of spec.predicates) {
    const column = dialect.quote(predicate.source);
    const values: readonly SourceValue[] | undefined = predicate.values;
    if (values !== undefined) {
      if (values.length === 0) throw new Error('Predikat tanpa nilai.');
      const [only] = values;
      conditions.push(
        values.length === 1 && only !== undefined
          ? `${column} = ${bind(only)}`
          : `${column} IN (${values.map((value) => bind(value)).join(', ')})`,
      );
    }
    if (predicate.min !== undefined) conditions.push(`${column} >= ${bind(predicate.min)}`);
    if (predicate.max !== undefined) conditions.push(`${column} <= ${bind(predicate.max)}`);
  }

  const keys = spec.keyColumns.map((column) => dialect.quote(column));
  if (spec.after !== undefined) {
    if (spec.after.length !== keys.length)
      throw new Error('Jumlah nilai kursor tidak sesuai kunci.');
    const placeholders = spec.after.map((value) => bind(value));
    conditions.push(
      keys.length === 1
        ? `${keys[0]} > ${placeholders[0]}`
        : `(${keys.join(', ')}) > (${placeholders.join(', ')})`,
    );
  }

  const relation = spec.schema
    ? `${dialect.quote(spec.schema)}.${dialect.quote(spec.relation)}`
    : dialect.quote(spec.relation);
  const columns = spec.columns.map((column) => dialect.quote(column)).join(', ');
  const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
  const order = keys.map((key) => `${key} ASC`).join(', ');
  return {
    text: `SELECT ${dialect.selectHint(spec.timeoutMs)}${columns} FROM ${relation}${where} ORDER BY ${order} LIMIT ${spec.limit}`,
    values,
  };
}
