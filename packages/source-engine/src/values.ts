import type { Scalar } from '@apihub/policy';
import type { FieldDescriptor, FieldType, ScalarType } from '@apihub/source-descriptor';
import { epochToNaive, isCalendarDate, isoSeconds, naiveToEpoch } from './timezone.js';

/**
 * Tiga arah konversi nilai mesin deklaratif:
 * 1. nilai filter client (teks URL) menjadi nilai kanonik bertipe;
 * 2. nilai kanonik (filter client atau batas grant) menjadi nilai parameter sumber;
 * 3. nilai sumber (baris SQL atau JSON) menjadi nilai kanonik record.
 * Semua fungsi menolak nilai yang tidak dikenal alih-alih menebak.
 */

/** Jenis kolom SQL hasil introspeksi; strategi http tidak punya jenis kolom. */
export const COLUMN_KINDS = [
  'text',
  'integer',
  'decimal',
  'float',
  'boolean',
  'date',
  'datetime_naive',
  'datetime_tz',
  'other',
] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];

export type SourceTarget =
  | { readonly kind: 'http' }
  | {
      readonly kind: 'sql';
      readonly dialect: 'postgresql' | 'mysql';
      readonly column: ColumnKind;
      readonly timeZone: string;
    };

export type InvalidReason = 'null' | 'type' | 'enum' | 'format' | 'size';
export type Decoded<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: InvalidReason };

const MAX_FILTER_STRING = 128;
const MAX_SOURCE_STRING = 10_000;
const MAX_ARRAY_ITEMS = 500;
const INTEGER_TEXT = /^-?\d{1,16}$/;
const DECIMAL_TEXT = /^-?\d{1,30}(?:\.\d{1,30})?$/;

function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}
const FILTER_INTEGER = /^-?\d{1,15}$/;
const FILTER_NUMBER = /^-?\d{1,15}(?:\.\d{1,10})?$/;
const DATE_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;
const ZONED_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}(?::?\d{2})?)$/i;
const MAX_DATETIME_TEXT = 40;

function ok<T>(value: T): Decoded<T> {
  return { ok: true, value };
}

function invalid(reason: InvalidReason): Decoded<never> {
  return { ok: false, reason };
}

export function isValidDateText(text: string): boolean {
  const match = DATE_TEXT.exec(text);
  return match !== null && isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** Waktu ISO 8601 dengan `Z` atau offset eksplisit menjadi epoch ms; teks tanpa zona ditolak. */
export function parseZonedDatetime(text: string): number | null {
  if (text.length > MAX_DATETIME_TEXT) return null;
  const match = ZONED_DATETIME.exec(text);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (!isCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null;
  const fraction = match[7] ? Math.floor(Number(`0.${match[7]}`) * 1000) : 0;
  const zone = match[8] ?? 'Z';
  let offsetMinutes = 0;
  if (zone.toUpperCase() !== 'Z') {
    const sign = zone.startsWith('-') ? -1 : 1;
    const digits = zone.slice(1).replace(':', '');
    const hours = Number(digits.slice(0, 2));
    const minutes = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
    if (hours > 14 || minutes > 59) return null;
    offsetMinutes = sign * (hours * 60 + minutes);
  }
  return Date.UTC(year, month - 1, day, hour, minute, second, fraction) - offsetMinutes * 60_000;
}

// ------------------------------------------------------------------ 1. filter client

/**
 * Teks parameter URL menjadi nilai kanonik untuk filter. Boolean diwakili `'true'`/`'false'`
 * karena batasan kebijakan hanya mengenal string dan angka.
 */
export function parseFilterValue(field: FieldDescriptor, text: string): Scalar | null {
  const type: FieldType = field.type;
  switch (type) {
    case 'string':
    case 'string[]':
      return text.length > 0 && text.length <= MAX_FILTER_STRING && !hasControlCharacter(text)
        ? text
        : null;
    case 'enum':
      return Object.values(field.values ?? {}).includes(text) ? text : null;
    case 'integer':
      return FILTER_INTEGER.test(text) ? Number(text) : null;
    case 'number':
      return FILTER_NUMBER.test(text) ? Number(text) : null;
    case 'boolean':
      return text === 'true' || text === 'false' ? text : null;
    case 'date':
      return isValidDateText(text) ? text : null;
    case 'datetime': {
      const epoch = parseZonedDatetime(text);
      return epoch === null ? null : isoSeconds(epoch);
    }
    case 'object[]':
      return null;
  }
}

// ------------------------------------------------------------------ 2. kanonik ke sumber

function reverseEnum(field: FieldDescriptor, canonical: string): string | undefined {
  for (const [code, value] of Object.entries(field.values ?? {})) {
    if (value === canonical) return code;
  }
  return undefined;
}

/**
 * Nilai kanonik menjadi nilai parameter sumber. `undefined` berarti tidak ada padanan di sumber
 * (kode enum tak dikenal, tipe tidak cocok). Pemanggil hanya boleh membuang nilai dari daftar
 * `in`/`eq` (mempersempit); batas rentang tanpa padanan wajib digagalkan (melebarkan akses).
 */
export function toSourceValue(
  field: FieldDescriptor,
  canonical: Scalar,
  target: SourceTarget,
): string | number | boolean | undefined {
  switch (field.type) {
    case 'enum': {
      if (typeof canonical !== 'string') return undefined;
      const code = reverseEnum(field, canonical);
      if (code === undefined) return undefined;
      if (target.kind === 'sql' && target.column === 'integer') {
        return INTEGER_TEXT.test(code) ? Number(code) : undefined;
      }
      return code;
    }
    case 'boolean': {
      if (canonical !== 'true' && canonical !== 'false') return undefined;
      if (target.kind === 'http') return canonical;
      if (target.dialect === 'mysql') return canonical === 'true' ? 1 : 0;
      return canonical === 'true';
    }
    case 'integer':
    case 'number':
      if (typeof canonical !== 'number' || !Number.isFinite(canonical)) return undefined;
      return target.kind === 'http' ? String(canonical) : canonical;
    case 'date':
      return typeof canonical === 'string' && isValidDateText(canonical) ? canonical : undefined;
    case 'datetime': {
      if (typeof canonical !== 'string') return undefined;
      const epoch = parseZonedDatetime(canonical);
      if (epoch === null) return undefined;
      if (target.kind === 'http' || target.column === 'datetime_tz') return isoSeconds(epoch);
      // Kolom tanpa zona dibandingkan dengan waktu dinding zona koneksi.
      return epochToNaive(epoch, target.timeZone);
    }
    case 'string':
    case 'string[]':
      return typeof canonical === 'string' ? canonical : undefined;
    case 'object[]':
      return undefined;
  }
}

// ------------------------------------------------------------------ 3. sumber ke kanonik

export interface DecodeContext {
  /** Jenis kolom SQL; tidak ada untuk JSON dari strategi http. */
  readonly column?: ColumnKind;
  /** Zona waktu teks tanggal-waktu tanpa zona (SQL). JSON tanpa zona ditolak. */
  readonly timeZone?: string;
}

function decodeDatetime(value: unknown, context: DecodeContext): Decoded<string> {
  if (typeof value !== 'string') return invalid('type');
  if (value.length > MAX_DATETIME_TEXT) return invalid('format');
  const zoned = parseZonedDatetime(value);
  if (zoned !== null) return ok(isoSeconds(zoned));
  if (context.timeZone === undefined || context.column === 'datetime_tz') return invalid('format');
  const naive = naiveToEpoch(value, context.timeZone);
  return naive === null ? invalid('format') : ok(isoSeconds(naive));
}

/** Satu nilai skalar sumber menjadi nilai kanonik; `null` sudah ditangani pemanggil. */
export function decodeScalar(
  type: ScalarType,
  value: unknown,
  context: DecodeContext,
): Decoded<string | number | boolean> {
  switch (type) {
    case 'string':
      if (typeof value === 'string') {
        return value.length <= MAX_SOURCE_STRING ? ok(value) : invalid('size');
      }
      if (typeof value === 'number' && Number.isSafeInteger(value)) return ok(String(value));
      return invalid('type');
    case 'integer':
      if (typeof value === 'number') {
        return Number.isSafeInteger(value) ? ok(value) : invalid('type');
      }
      if (typeof value === 'string' && INTEGER_TEXT.test(value)) {
        const parsed = Number(value);
        return Number.isSafeInteger(parsed) ? ok(parsed) : invalid('size');
      }
      return invalid('type');
    case 'number':
      if (typeof value === 'number') return Number.isFinite(value) ? ok(value) : invalid('type');
      if (typeof value === 'string' && DECIMAL_TEXT.test(value)) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? ok(parsed) : invalid('size');
      }
      return invalid('type');
    case 'boolean':
      if (typeof value === 'boolean') return ok(value);
      if (value === 0 || value === 1) return ok(value === 1);
      return invalid('type');
    case 'date':
      return typeof value === 'string' && isValidDateText(value) ? ok(value) : invalid('format');
    case 'datetime':
      return decodeDatetime(value, context);
  }
}

/** Kode enum sumber (teks atau bilangan bulat) menjadi nilai kanonik; kode tak terdaftar ditolak. */
export function decodeEnum(field: FieldDescriptor, value: unknown): Decoded<string> {
  let code: string;
  if (typeof value === 'string') code = value;
  else if (typeof value === 'number' && Number.isSafeInteger(value)) code = String(value);
  else return invalid('type');
  const values = field.values ?? {};
  // Object.hasOwn: kode seperti "constructor" tidak boleh terbaca dari prototipe.
  return Object.hasOwn(values, code) ? ok(values[code] as string) : invalid('enum');
}

/** Nilai sumber yang terdaftar di `null_values` (misalnya `0000-00-00`) dianggap kosong. */
export function isDeclaredNull(field: FieldDescriptor, value: unknown): boolean {
  if (field.null_values === undefined) return false;
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  return field.null_values.includes(String(value));
}

export function decodeStringArray(value: unknown): Decoded<string[]> {
  if (!Array.isArray(value)) return invalid('type');
  if (value.length > MAX_ARRAY_ITEMS) return invalid('size');
  const items: string[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'string' || item.length > 1000) return invalid('type');
    items.push(item);
  }
  return ok(items);
}

export { MAX_ARRAY_ITEMS };
