import { z } from 'zod';
import { DATA_ENDPOINTS, catalogFieldNames } from './catalog.js';

export const PUBLICATION_TYPES = [
  'journal_article',
  'conference_paper',
  'book',
  'book_chapter',
  'patent',
  'other',
] as const;

export type PublicationType = (typeof PUBLICATION_TYPES)[number];

export const ORGANIZATION_CODE_PATTERN = /^[A-Z0-9_-]{2,32}$/;
const FIELD_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const YEAR_PATTERN = /^\d{4}$/;
const PAGE_SIZE_PATTERN = /^\d{1,3}$/;
const MIN_YEAR = 1950;
const MAX_YEAR = 2100;
const MAX_ORGANIZATION_CODES = 20;
const MAX_FIELDS = 30;
const MAX_CURSOR_LENGTH = 512;
const MAX_DATETIME_LENGTH = 40;

/** Pseudonim ADR-008: awalan domain + 20 karakter base32 (RFC 4648, huruf kecil). */
export const PUBLICATION_ID_PATTERN = /^pub_[a-z2-7]{20}$/;
export const LECTURER_ID_PATTERN = /^lec_[a-z2-7]{20}$/;

export const LIST_PUBLICATIONS_PARAMETERS = [
  'organization_id',
  'year_from',
  'year_to',
  'type',
  'updated_since',
  'fields',
  'cursor',
  'page_size',
] as const;

export interface ListPublicationsQuery {
  readonly organizationIds?: readonly string[];
  readonly yearFrom?: number;
  readonly yearTo?: number;
  readonly type?: PublicationType;
  /** ISO 8601 UTC dinormalisasi ke presisi milidetik. */
  readonly updatedSince?: string;
  readonly fields?: readonly string[];
  readonly cursor?: string;
  readonly pageSize: number;
}

export type QueryParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: 'UNKNOWN_PARAMETER' | 'INVALID_PARAMETER';
      /** Nama parameter yang bermasalah; nilai parameter tidak pernah disertakan. */
      readonly parameter: string;
      readonly detail: string;
    };

type RawQuery = Readonly<Record<string, unknown>>;

function invalid(parameter: string, detail: string): QueryParseResult<never> {
  return { ok: false, code: 'INVALID_PARAMETER', parameter, detail };
}

function splitList(value: string): string[] {
  return value.split(',');
}

function parseYear(name: string, value: string): number | QueryParseResult<never> {
  if (!YEAR_PATTERN.test(value)) return invalid(name, `Parameter ${name} harus tahun empat digit.`);
  const year = Number(value);
  if (year < MIN_YEAR || year > MAX_YEAR) {
    return invalid(name, `Parameter ${name} harus di antara ${MIN_YEAR} dan ${MAX_YEAR}.`);
  }
  return year;
}

/**
 * Validasi ketat parameter API-01 (SDD §7.3). Parameter tak dikenal ditolak; parameter yang
 * diulang ditolak; setiap string dibatasi panjangnya.
 */
export function parseListPublicationsQuery(
  raw: RawQuery,
  now: Date = new Date(),
): QueryParseResult<ListPublicationsQuery> {
  const endpoint = DATA_ENDPOINTS.listPublications;
  const allowed = new Set<string>(LIST_PUBLICATIONS_PARAMETERS);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      return {
        ok: false,
        code: 'UNKNOWN_PARAMETER',
        parameter: key.slice(0, 64),
        detail: 'Request memuat parameter yang tidak dikenal endpoint ini.',
      };
    }
  }

  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {
      return invalid(key, `Parameter ${key} hanya boleh muncul satu kali.`);
    }
    if (value.length === 0) return invalid(key, `Parameter ${key} tidak boleh kosong.`);
    values[key] = value;
  }

  let organizationIds: string[] | undefined;
  const organizationParam = values['organization_id'];
  if (organizationParam !== undefined) {
    const codes = splitList(organizationParam);
    if (codes.length > MAX_ORGANIZATION_CODES) {
      return invalid(
        'organization_id',
        `Parameter organization_id maksimum ${MAX_ORGANIZATION_CODES} kode.`,
      );
    }
    if (!codes.every((code) => ORGANIZATION_CODE_PATTERN.test(code))) {
      return invalid('organization_id', 'Kode organisasi tidak sesuai format.');
    }
    organizationIds = [...new Set(codes)];
  }

  let yearFrom: number | undefined;
  let yearTo: number | undefined;
  const yearFromParam = values['year_from'];
  if (yearFromParam !== undefined) {
    const parsed = parseYear('year_from', yearFromParam);
    if (typeof parsed !== 'number') return parsed;
    yearFrom = parsed;
  }
  const yearToParam = values['year_to'];
  if (yearToParam !== undefined) {
    const parsed = parseYear('year_to', yearToParam);
    if (typeof parsed !== 'number') return parsed;
    yearTo = parsed;
  }
  if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) {
    return invalid('year_from', 'Parameter year_from tidak boleh lebih besar dari year_to.');
  }

  let type: PublicationType | undefined;
  const typeParam = values['type'];
  if (typeParam !== undefined) {
    if (!(PUBLICATION_TYPES as readonly string[]).includes(typeParam)) {
      return invalid('type', 'Nilai parameter type tidak dikenal.');
    }
    type = typeParam as PublicationType;
  }

  let updatedSince: string | undefined;
  const updatedParam = values['updated_since'];
  if (updatedParam !== undefined) {
    const parsed = z.iso.datetime().safeParse(updatedParam);
    if (updatedParam.length > MAX_DATETIME_LENGTH || !parsed.success) {
      return invalid(
        'updated_since',
        'Parameter updated_since harus waktu ISO 8601 UTC berakhiran Z.',
      );
    }
    const instant = new Date(updatedParam);
    if (instant.getTime() > now.getTime()) {
      return invalid('updated_since', 'Parameter updated_since tidak boleh di masa depan.');
    }
    updatedSince = instant.toISOString();
  }

  let fields: string[] | undefined;
  const fieldsParam = values['fields'];
  if (fieldsParam !== undefined) {
    const names = splitList(fieldsParam);
    if (names.length > MAX_FIELDS) {
      return invalid('fields', `Parameter fields maksimum ${MAX_FIELDS} nama field.`);
    }
    const known = new Set(catalogFieldNames(endpoint.resource));
    if (!names.every((name) => FIELD_NAME_PATTERN.test(name) && known.has(name))) {
      return invalid('fields', 'Parameter fields memuat nama field yang tidak dikenal.');
    }
    fields = [...new Set(names)];
  }

  let cursor: string | undefined;
  const cursorParam = values['cursor'];
  if (cursorParam !== undefined) {
    if (cursorParam.length > MAX_CURSOR_LENGTH || !CURSOR_PATTERN.test(cursorParam)) {
      return invalid('cursor', 'Parameter cursor tidak sesuai format.');
    }
    cursor = cursorParam;
  }

  let pageSize: number = endpoint.defaultPageSize;
  const pageSizeParam = values['page_size'];
  if (pageSizeParam !== undefined) {
    const parsed = Number(pageSizeParam);
    if (!PAGE_SIZE_PATTERN.test(pageSizeParam) || parsed < 1 || parsed > endpoint.maxPageSize) {
      return invalid('page_size', `Parameter page_size harus 1 sampai ${endpoint.maxPageSize}.`);
    }
    pageSize = parsed;
  }

  return {
    ok: true,
    value: { organizationIds, yearFrom, yearTo, type, updatedSince, fields, cursor, pageSize },
  };
}

export const publicationAuthorSchema = z.strictObject({
  display_name: z.string().min(1).max(255),
  lecturer_id: z.string().regex(LECTURER_ID_PATTERN).nullable(),
  is_internal: z.boolean(),
});

/**
 * Model kanonik `publications`. Adapter memvalidasi setiap record terhadap skema ini; atribut batas
 * (`organization_ids`, `publication_year`) wajib ada walaupun tidak dikirim ke client (ADR-013).
 */
export const publicationRecordSchema = z.strictObject({
  publication_id: z.string().regex(PUBLICATION_ID_PATTERN),
  title: z.string().min(1).max(1000),
  publication_type: z.enum(PUBLICATION_TYPES),
  publication_year: z.number().int().min(MIN_YEAR).max(MAX_YEAR),
  venue_name: z.string().min(1).max(500).nullable(),
  doi: z.string().min(1).max(255).nullable(),
  url: z.string().min(1).max(2048).nullable(),
  indexing: z.array(z.string().min(1).max(64)).max(50),
  authors: z.array(publicationAuthorSchema).max(200),
  organization_ids: z.array(z.string().regex(ORGANIZATION_CODE_PATTERN)).max(50),
  updated_at: z.iso.datetime(),
});

export type PublicationRecord = z.infer<typeof publicationRecordSchema>;
