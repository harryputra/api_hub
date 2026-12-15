import type { QueryParseResult } from '@apihub/contracts';
import type { Constraint, Scalar } from '@apihub/policy';
import type { ResourceDescriptor } from '@apihub/source-descriptor';
import { parseFilterValue } from './values.js';

/**
 * Parameter URL endpoint deklaratif diturunkan dari bagian `filters` deskriptor:
 * - filter dengan operator `eq`/`in` memakai `<nama>`; daftar dipisah koma berarti `in`;
 * - filter yang hanya punya satu operator rentang (misalnya `updated_since: [gte]`) memakai
 *   `<nama>` dengan operator itu;
 * - selebihnya `gte` memakai `<nama>_from` dan `lte` memakai `<nama>_to`.
 * Pola ini sama dengan API-01 (`year_from`, `year_to`, `updated_since`).
 */
export const RESERVED_PARAMETERS = ['fields', 'cursor', 'page_size'] as const;

export type FilterParameterOp = 'eq_in' | 'gte' | 'lte';

export interface FilterParameter {
  readonly param: string;
  readonly field: string;
  readonly op: FilterParameterOp;
  /** `in` diizinkan (daftar dipisah koma). */
  readonly list: boolean;
  /** `eq` diizinkan (satu nilai). */
  readonly single: boolean;
}

export interface ResourceQuery {
  readonly constraints: readonly Constraint[];
  readonly fields?: readonly string[];
  readonly cursor?: string;
  readonly pageSize: number;
}

const MAX_LIST_VALUES = 50;
const MAX_PARAMETER_LENGTH = 2048;
const FIELD_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const CURSOR_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_CURSOR_LENGTH = 512;
const PAGE_SIZE_PATTERN = /^\d{1,4}$/;

/** Daftar parameter filter resource. Bentrok nama adalah galat deskriptor (gagal start). */
export function filterParameters(descriptor: ResourceDescriptor): FilterParameter[] {
  const parameters: FilterParameter[] = [];
  for (const [name, access] of Object.entries(descriptor.filters)) {
    const ops = new Set(access.ops);
    const equality = ops.has('eq') || ops.has('in');
    const ranges = (['gte', 'lte'] as const).filter((op) => ops.has(op));
    if (equality) {
      parameters.push({
        param: name,
        field: access.field,
        op: 'eq_in',
        list: ops.has('in'),
        single: ops.has('eq'),
      });
    }
    const [onlyRange] = ranges;
    if (!equality && ranges.length === 1 && onlyRange !== undefined) {
      parameters.push({
        param: name,
        field: access.field,
        op: onlyRange,
        list: false,
        single: true,
      });
    } else {
      for (const op of ranges) {
        parameters.push({
          param: `${name}${op === 'gte' ? '_from' : '_to'}`,
          field: access.field,
          op,
          list: false,
          single: true,
        });
      }
    }
  }
  const seen = new Set<string>(RESERVED_PARAMETERS);
  for (const parameter of parameters) {
    if (seen.has(parameter.param)) {
      throw new Error(
        `Deskriptor ${descriptor.id}: parameter filter "${parameter.param}" bentrok dengan parameter lain.`,
      );
    }
    seen.add(parameter.param);
  }
  return parameters;
}

function invalid(parameter: string, detail: string): QueryParseResult<never> {
  return { ok: false, code: 'INVALID_PARAMETER', parameter, detail };
}

/**
 * Validasi ketat kueri endpoint deklaratif: parameter tak dikenal dan parameter berulang ditolak,
 * setiap nilai dibatasi panjang dan tipenya, nilai enum harus kanonik. Nilai parameter tidak
 * pernah masuk ke pesan galat. Filter dikembalikan sebagai batasan untuk diiris dengan batas grant.
 */
export function parseResourceQuery(
  descriptor: ResourceDescriptor,
  parameters: readonly FilterParameter[],
  raw: Readonly<Record<string, unknown>>,
  outputFields: readonly string[],
): QueryParseResult<ResourceQuery> {
  const byName = new Map(parameters.map((parameter) => [parameter.param, parameter]));
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!byName.has(key) && !(RESERVED_PARAMETERS as readonly string[]).includes(key)) {
      return {
        ok: false,
        code: 'UNKNOWN_PARAMETER',
        parameter: key.slice(0, 64),
        detail: 'Request memuat parameter yang tidak dikenal endpoint ini.',
      };
    }
    if (typeof value !== 'string')
      return invalid(key, `Parameter ${key} hanya boleh muncul satu kali.`);
    if (value.length === 0) return invalid(key, `Parameter ${key} tidak boleh kosong.`);
    if (value.length > MAX_PARAMETER_LENGTH)
      return invalid(key, `Parameter ${key} terlalu panjang.`);
    values[key] = value;
  }

  const constraints: Constraint[] = [];
  const ranges = new Map<string, { from?: Scalar; to?: Scalar; param: string }>();
  for (const parameter of parameters) {
    const text = values[parameter.param];
    if (text === undefined) continue;
    const field = descriptor.fields[parameter.field];
    if (!field) {
      throw new Error(`Deskriptor ${descriptor.id}: filter merujuk field "${parameter.field}".`);
    }
    if (parameter.op === 'eq_in') {
      const items = [...new Set(text.split(','))];
      if (items.length > MAX_LIST_VALUES) {
        return invalid(
          parameter.param,
          `Parameter ${parameter.param} maksimum ${MAX_LIST_VALUES} nilai.`,
        );
      }
      if (items.length > 1 && !parameter.list) {
        return invalid(parameter.param, `Parameter ${parameter.param} hanya menerima satu nilai.`);
      }
      const parsed: Scalar[] = [];
      for (const item of items) {
        const value = parseFilterValue(field, item);
        if (value === null) {
          return invalid(parameter.param, `Nilai parameter ${parameter.param} tidak valid.`);
        }
        parsed.push(value);
      }
      const [first] = parsed;
      if (parsed.length === 1 && parameter.single && first !== undefined) {
        constraints.push({ attribute: parameter.field, op: 'eq', value: first });
      } else {
        constraints.push({ attribute: parameter.field, op: 'in', value: parsed });
      }
      continue;
    }
    const value = parseFilterValue(field, text);
    if (value === null) {
      return invalid(parameter.param, `Nilai parameter ${parameter.param} tidak valid.`);
    }
    constraints.push({ attribute: parameter.field, op: parameter.op, value });
    const range = ranges.get(parameter.field) ?? { param: parameter.param };
    if (parameter.op === 'gte') range.from = value;
    else range.to = value;
    ranges.set(parameter.field, range);
  }
  for (const range of ranges.values()) {
    if (range.from !== undefined && range.to !== undefined && range.from > range.to) {
      return invalid(range.param, 'Batas bawah rentang tidak boleh lebih besar dari batas atas.');
    }
  }

  let fields: string[] | undefined;
  const fieldsParam = values['fields'];
  if (fieldsParam !== undefined) {
    const names = fieldsParam.split(',');
    if (names.length > outputFields.length) {
      return invalid('fields', 'Parameter fields memuat terlalu banyak nama field.');
    }
    if (!names.every((name) => FIELD_NAME_PATTERN.test(name) && outputFields.includes(name))) {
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

  const { page_size_default: pageSizeDefault, page_size_max: pageSizeMax } = descriptor.limits;
  let pageSize = pageSizeDefault;
  const pageSizeParam = values['page_size'];
  if (pageSizeParam !== undefined) {
    const parsed = Number(pageSizeParam);
    if (!PAGE_SIZE_PATTERN.test(pageSizeParam) || parsed < 1 || parsed > pageSizeMax) {
      return invalid('page_size', `Parameter page_size harus 1 sampai ${pageSizeMax}.`);
    }
    pageSize = parsed;
  }

  return {
    ok: true,
    value: {
      constraints,
      ...(fields ? { fields } : {}),
      ...(cursor ? { cursor } : {}),
      pageSize,
    },
  };
}
