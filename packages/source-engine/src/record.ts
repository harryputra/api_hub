import type { DomainCode } from '@apihub/contracts';
import type {
  FieldDescriptor,
  ItemFieldDescriptor,
  ResourceDescriptor,
} from '@apihub/source-descriptor';
import {
  decodeEnum,
  decodeScalar,
  decodeStringArray,
  isDeclaredNull,
  MAX_ARRAY_ITEMS,
  type ColumnKind,
  type DecodeContext,
  type Decoded,
  type InvalidReason,
} from './values.js';

/** Identifier publik ADR-008 dari identifier alami. */
export type PseudonymFunction = (naturalId: string) => string;
/** Penyedia pseudonim per domain kunci dan awalan; `undefined` bila kunci domain tidak dikonfigurasi. */
export type PseudonymProvider = (
  domain: DomainCode,
  prefix: string,
) => PseudonymFunction | undefined;

export type DecodeResult =
  | { readonly ok: true; readonly record: Record<string, unknown> }
  | { readonly ok: false; readonly field: string; readonly reason: InvalidReason };

/** Membaca properti milik objek sendiri sepanjang jalur bertitik; prototipe tidak pernah dibaca. */
export function readPath(value: unknown, path: string): unknown {
  let current: unknown = value;
  for (const segment of path.split('.')) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) return undefined;
    if (!Object.hasOwn(current, segment)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

type FieldDecoder = (row: unknown) => Decoded<unknown>;

function pseudonymOf(
  provider: PseudonymProvider,
  config: NonNullable<FieldDescriptor['pseudonym']>,
  where: string,
): PseudonymFunction {
  const fn = provider(config.key, config.prefix);
  if (!fn) {
    throw new Error(`Kunci pseudonim domain ${config.key} tidak dikonfigurasi (${where}).`);
  }
  return fn;
}

function withPseudonym(
  decoded: Decoded<unknown>,
  pseudonym: PseudonymFunction | undefined,
): Decoded<unknown> {
  if (!decoded.ok || pseudonym === undefined || decoded.value === null) return decoded;
  const { value } = decoded;
  if (typeof value === 'string') return { ok: true, value: pseudonym(value) };
  if (typeof value === 'number') return { ok: true, value: pseudonym(value.toString()) };
  return { ok: false, reason: 'type' };
}

function itemDecoder(
  name: string,
  item: ItemFieldDescriptor,
  provider: PseudonymProvider,
): (entry: unknown) => Decoded<unknown> {
  const pseudonym = item.pseudonym ? pseudonymOf(provider, item.pseudonym, name) : undefined;
  return (entry) => {
    const raw = readPath(entry, item.source);
    if (raw === null || raw === undefined) {
      return item.nullable ? { ok: true, value: null } : { ok: false, reason: 'null' };
    }
    return withPseudonym(decodeScalar(item.type, raw, {}), pseudonym);
  };
}

/**
 * Pemeta baris sumber ke record kanonik berdasarkan deskriptor. Setiap nilai divalidasi menurut
 * tipe field; satu nilai yang tidak sah menggugurkan seluruh record (dibuang dan dihitung, rencana
 * pilot P-3 dan P-5). Record berisi semua field deskriptor: atribut batas diperlukan Constraint
 * Guard, proyeksi field dilakukan sesudahnya.
 */
export class RecordDecoder {
  private readonly fields: readonly (readonly [string, FieldDecoder])[];

  constructor(
    descriptor: ResourceDescriptor,
    provider: PseudonymProvider,
    options: {
      /** Membaca nilai sumber dari baris: kolom SQL atau jalur JSON. */
      readonly read: (row: unknown, source: string) => unknown;
      /** Konteks konversi per kolom sumber (jenis kolom SQL dan zona waktu). */
      readonly context: (source: string) => DecodeContext;
    },
  ) {
    this.fields = Object.entries(descriptor.fields).map(([name, field]) => [
      name,
      this.fieldDecoder(name, field, provider, options),
    ]);
  }

  decode(row: unknown): DecodeResult {
    const record: Record<string, unknown> = {};
    for (const [name, decode] of this.fields) {
      const decoded = decode(row);
      if (!decoded.ok) return { ok: false, field: name, reason: decoded.reason };
      record[name] = decoded.value;
    }
    return { ok: true, record };
  }

  private fieldDecoder(
    name: string,
    field: FieldDescriptor,
    provider: PseudonymProvider,
    options: {
      readonly read: (row: unknown, source: string) => unknown;
      readonly context: (source: string) => DecodeContext;
    },
  ): FieldDecoder {
    const context = options.context(field.source);
    const pseudonym = field.pseudonym ? pseudonymOf(provider, field.pseudonym, name) : undefined;
    const items = Object.entries(field.items ?? {}).map(
      ([itemName, item]) => [itemName, itemDecoder(`${name}.${itemName}`, item, provider)] as const,
    );
    return (row) => {
      const raw = options.read(row, field.source);
      if (raw === null || raw === undefined || isDeclaredNull(field, raw)) {
        return field.nullable ? { ok: true, value: null } : { ok: false, reason: 'null' };
      }
      switch (field.type) {
        case 'enum':
          return decodeEnum(field, raw);
        case 'string[]':
          return decodeStringArray(raw);
        case 'object[]':
          return decodeObjects(raw, items);
        default:
          return withPseudonym(decodeScalar(field.type, raw, context), pseudonym);
      }
    };
  }
}

function decodeObjects(
  raw: unknown,
  items: readonly (readonly [string, (entry: unknown) => Decoded<unknown>])[],
): Decoded<unknown> {
  if (!Array.isArray(raw)) return { ok: false, reason: 'type' };
  if (raw.length > MAX_ARRAY_ITEMS) return { ok: false, reason: 'size' };
  const result: Record<string, unknown>[] = [];
  for (const entry of raw as unknown[]) {
    const object: Record<string, unknown> = {};
    for (const [name, decode] of items) {
      const decoded = decode(entry);
      if (!decoded.ok) return decoded;
      object[name] = decoded.value;
    }
    result.push(object);
  }
  return { ok: true, value: result };
}

/** Konteks konversi SQL: jenis kolom dari introspeksi dan zona waktu koneksi. */
export function sqlDecodeContext(
  columns: ReadonlyMap<string, { readonly kind: ColumnKind }>,
  timeZone: string,
): (source: string) => DecodeContext {
  return (source) => {
    const column = columns.get(source)?.kind;
    return column === undefined ? { timeZone } : { column, timeZone };
  };
}
