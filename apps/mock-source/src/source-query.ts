import {
  SOURCE_PUBLICATION_TYPES,
  type SourcePublication,
  type SourcePublicationType,
} from './dataset.js';

/** Parameter kueri yang dipahami Mock Source; selain ini ditolak seperti sumber yang ketat. */
export const SOURCE_QUERY_PARAMETERS = [
  'units',
  'years',
  'year_min',
  'year_max',
  'type',
  'updated_since',
  'after',
  'limit',
] as const;

export const SOURCE_DEFAULT_LIMIT = 50;
export const SOURCE_MAX_LIMIT = 200;

export interface SourceQuery {
  readonly units?: ReadonlySet<string>;
  readonly years?: ReadonlySet<number>;
  readonly yearMin?: number;
  readonly yearMax?: number;
  readonly type?: SourcePublicationType;
  readonly updatedSince?: number;
  readonly after?: string;
  readonly limit: number;
}

export interface SourcePage {
  readonly items: readonly SourcePublication[];
  readonly next_after: string | null;
}

export class SourceQueryError extends Error {
  constructor(
    readonly parameter: string,
    message: string,
  ) {
    super(message);
    this.name = 'SourceQueryError';
  }
}

const UNIT_PATTERN = /^[A-Z0-9_-]{2,32}$/;
const YEAR_PATTERN = /^\d{4}$/;
const ID_PATTERN = /^P\d{6}$/;
const LIMIT_PATTERN = /^\d{1,3}$/;

function single(raw: Readonly<Record<string, unknown>>, name: string): string | undefined {
  const value = raw[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    throw new SourceQueryError(name, `Parameter ${name} tidak valid.`);
  }
  return value;
}

function year(name: string, value: string): number {
  if (!YEAR_PATTERN.test(value)) throw new SourceQueryError(name, `Parameter ${name} harus tahun.`);
  return Number(value);
}

function isSourceType(value: string): value is SourcePublicationType {
  return (SOURCE_PUBLICATION_TYPES as readonly string[]).includes(value);
}

export function parseSourceQuery(raw: Readonly<Record<string, unknown>>): SourceQuery {
  const allowed = new Set<string>(SOURCE_QUERY_PARAMETERS);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw new SourceQueryError(key.slice(0, 64), 'Parameter tidak dikenal.');
  }
  const units = single(raw, 'units');
  const years = single(raw, 'years');
  const yearMin = single(raw, 'year_min');
  const yearMax = single(raw, 'year_max');
  const type = single(raw, 'type');
  const updatedSince = single(raw, 'updated_since');
  const after = single(raw, 'after');
  const limit = single(raw, 'limit');

  const query: {
    -readonly [K in keyof SourceQuery]: SourceQuery[K];
  } = { limit: SOURCE_DEFAULT_LIMIT };
  if (units !== undefined) {
    const codes = units.split(',');
    if (codes.length > 100 || !codes.every((code) => UNIT_PATTERN.test(code))) {
      throw new SourceQueryError('units', 'Parameter units tidak valid.');
    }
    query.units = new Set(codes);
  }
  if (years !== undefined) {
    const values = years.split(',');
    if (values.length > 200)
      throw new SourceQueryError('years', 'Parameter years terlalu panjang.');
    query.years = new Set(values.map((value) => year('years', value)));
  }
  if (yearMin !== undefined) query.yearMin = year('year_min', yearMin);
  if (yearMax !== undefined) query.yearMax = year('year_max', yearMax);
  if (type !== undefined) {
    if (!isSourceType(type)) throw new SourceQueryError('type', 'Parameter type tidak dikenal.');
    query.type = type;
  }
  if (updatedSince !== undefined) {
    const parsed = Date.parse(updatedSince);
    if (Number.isNaN(parsed)) {
      throw new SourceQueryError('updated_since', 'Parameter updated_since tidak valid.');
    }
    query.updatedSince = parsed;
  }
  if (after !== undefined) {
    if (!ID_PATTERN.test(after))
      throw new SourceQueryError('after', 'Parameter after tidak valid.');
    query.after = after;
  }
  if (limit !== undefined) {
    const value = LIMIT_PATTERN.test(limit) ? Number(limit) : 0;
    if (value < 1 || value > SOURCE_MAX_LIMIT) {
      throw new SourceQueryError('limit', `Parameter limit harus 1 sampai ${SOURCE_MAX_LIMIT}.`);
    }
    query.limit = value;
  }
  return query;
}

function matches(publication: SourcePublication, query: SourceQuery): boolean {
  if (query.after !== undefined && publication.id <= query.after) return false;
  if (query.units && !publication.units.some((unit) => query.units?.has(unit))) return false;
  if (query.years && !query.years.has(publication.year)) return false;
  if (query.yearMin !== undefined && publication.year < query.yearMin) return false;
  if (query.yearMax !== undefined && publication.year > query.yearMax) return false;
  if (query.type !== undefined && publication.type !== query.type) return false;
  if (query.updatedSince !== undefined && Date.parse(publication.updated_at) < query.updatedSince) {
    return false;
  }
  return true;
}

/** Halaman berurut ID alami; `next_after` terisi bila masih ada record yang cocok. */
export function querySource(
  publications: readonly SourcePublication[],
  query: SourceQuery,
): SourcePage {
  const items: SourcePublication[] = [];
  for (const publication of publications) {
    if (!matches(publication, query)) continue;
    if (items.length === query.limit) {
      return { items, next_after: items[items.length - 1]?.id ?? null };
    }
    items.push(publication);
  }
  return { items, next_after: null };
}
