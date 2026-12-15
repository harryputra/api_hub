import { findResource, type ConstraintOperator } from '@apihub/contracts';
import {
  JSON_PATH_PATTERN,
  SQL_IDENTIFIER_PATTERN,
  SQL_KINDS,
  type ConnectionDescriptor,
  type FieldDescriptor,
  type FieldType,
  type ResourceDescriptor,
  type WherePredicate,
} from './schema.js';

export type IssueSeverity = 'error' | 'warning';

export const ISSUE_CODES = [
  'FILE_UNREADABLE',
  'FILE_TOO_LARGE',
  'YAML_SYNTAX',
  'SCHEMA',
  'DUPLICATE_ID',
  'UNKNOWN_CONNECTION',
  'STRATEGY_CONNECTION_MISMATCH',
  'FIELDS_EMPTY',
  'UNKNOWN_FIELD',
  'SOURCE_INVALID',
  'ARRAY_TYPE_STRATEGY',
  'ENUM_VALUES_REQUIRED',
  'ENUM_VALUES_FORBIDDEN',
  'ENUM_NOT_BIJECTIVE',
  'ITEMS_INVALID',
  'PSEUDONYM_TYPE',
  'PSEUDONYM_FILTER',
  'PSEUDONYM_KEY_CONFLICT',
  'CLASSIFICATION_FORBIDDEN',
  'PERSONAL_DATA_PUBLIC',
  'NULL_VALUES_NOT_NULLABLE',
  'KEY_FIELD_INVALID',
  'OPERATOR_NOT_SUPPORTED',
  'QUERY_MAPPING_MISSING',
  'PAGE_SIZE',
  'TIMEOUT_EXCEEDS_CONNECTION',
  'WHERE_INVALID',
  'REPLICA_STALENESS',
  'SECRET_LITERAL',
  'CATALOG_RESOURCE_UNKNOWN',
  'CATALOG_FIELD_MISSING',
  'CATALOG_FIELD_UNKNOWN',
  'CATALOG_MISMATCH',
  'CATALOG_BOUND_MISSING',
  'BOUND_ATTRIBUTE_MISMATCH',
] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];

export interface DescriptorIssue {
  readonly severity: IssueSeverity;
  readonly code: IssueCode;
  readonly file: string;
  /** Jalur bertitik di dalam berkas, misalnya `fields.status.values`. Kosong = seluruh berkas. */
  readonly path: string;
  readonly message: string;
}

export interface Loaded<T> {
  readonly file: string;
  readonly descriptor: T;
}

export interface DescriptorSet {
  readonly connections: readonly Loaded<ConnectionDescriptor>[];
  readonly resources: readonly Loaded<ResourceDescriptor>[];
}

export interface ValidateOptions {
  /**
   * Cocokkan resource yang terdaftar di katalog kontrak (`@apihub/contracts`). Resource yang belum
   * ada di katalog hanya menghasilkan peringatan.
   */
  readonly catalog?: boolean;
}

const OPERATORS_BY_TYPE: Readonly<Record<FieldType, readonly ConstraintOperator[]>> = {
  string: ['eq', 'in'],
  enum: ['eq', 'in'],
  boolean: ['eq'],
  integer: ['eq', 'in', 'gte', 'lte'],
  number: ['eq', 'in', 'gte', 'lte'],
  date: ['eq', 'in', 'gte', 'lte'],
  datetime: ['eq', 'in', 'gte', 'lte'],
  'string[]': ['in'],
  'object[]': [],
};

const KEY_TYPES: ReadonlySet<FieldType> = new Set(['string', 'integer', 'date', 'datetime']);
const PSEUDONYM_TYPES: ReadonlySet<FieldType> = new Set(['string', 'integer']);
const ARRAY_TYPES: ReadonlySet<FieldType> = new Set(['string[]', 'object[]']);
const SECRET_LIKE = /key|token|secret|pass|auth|sig/i;
const MAX_FIELDS = 200;

/** Operator batas dan filter yang bermakna untuk tipe field. */
export function operatorsForType(type: FieldType): readonly ConstraintOperator[] {
  return OPERATORS_BY_TYPE[type];
}

/** Tipe yang keluar di API: field berpseudonim selalu string. */
export function outputType(field: Pick<FieldDescriptor, 'type' | 'pseudonym'>): FieldType {
  return field.pseudonym ? 'string' : field.type;
}

function isSqlStrategy(strategy: ResourceDescriptor['strategy']): boolean {
  return strategy !== 'http';
}

class IssueList {
  readonly items: DescriptorIssue[] = [];

  constructor(private readonly file: string) {}

  error(code: IssueCode, path: string, message: string): void {
    this.items.push({ severity: 'error', code, file: this.file, path, message });
  }

  warning(code: IssueCode, path: string, message: string): void {
    this.items.push({ severity: 'warning', code, file: this.file, path, message });
  }
}

function checkField(
  issues: IssueList,
  resource: ResourceDescriptor,
  name: string,
  field: FieldDescriptor,
): void {
  const path = `fields.${name}`;
  const sql = isSqlStrategy(resource.strategy);
  const sourcePattern = sql ? SQL_IDENTIFIER_PATTERN : JSON_PATH_PATTERN;
  if (!sourcePattern.test(field.source)) {
    issues.error(
      'SOURCE_INVALID',
      `${path}.source`,
      sql
        ? `"${field.source}" bukan nama kolom SQL yang aman.`
        : `"${field.source}" bukan jalur JSON yang sah.`,
    );
  }
  if (sql && ARRAY_TYPES.has(field.type)) {
    issues.error(
      'ARRAY_TYPE_STRATEGY',
      `${path}.type`,
      `Tipe ${field.type} hanya didukung strategi http; untuk SQL sediakan kolom skalar di view.`,
    );
  }

  if (field.type === 'enum') {
    const entries = Object.entries(field.values ?? {});
    if (entries.length === 0) {
      issues.error(
        'ENUM_VALUES_REQUIRED',
        `${path}.values`,
        'Field enum wajib memiliki peta nilai.',
      );
    }
    const seen = new Map<string, string>();
    for (const [code, canonical] of entries) {
      const previous = seen.get(canonical);
      if (previous !== undefined) {
        issues.error(
          'ENUM_NOT_BIJECTIVE',
          `${path}.values.${code}`,
          `Nilai kanonik "${canonical}" sudah dipakai kode "${previous}"; batas dan filter tidak dapat diterjemahkan balik.`,
        );
      } else {
        seen.set(canonical, code);
      }
    }
  } else if (field.values !== undefined) {
    issues.error('ENUM_VALUES_FORBIDDEN', `${path}.values`, 'Peta nilai hanya untuk tipe enum.');
  }

  if (field.type === 'object[]') {
    const items = Object.entries(field.items ?? {});
    if (items.length === 0) {
      issues.error('ITEMS_INVALID', `${path}.items`, 'Tipe object[] wajib memiliki sub-field.');
    }
    for (const [itemName, item] of items) {
      if (!JSON_PATH_PATTERN.test(item.source)) {
        issues.error(
          'SOURCE_INVALID',
          `${path}.items.${itemName}.source`,
          `"${item.source}" bukan jalur JSON yang sah.`,
        );
      }
      if (item.pseudonym && !PSEUDONYM_TYPES.has(item.type)) {
        issues.error(
          'PSEUDONYM_TYPE',
          `${path}.items.${itemName}.pseudonym`,
          'Pseudonim hanya untuk identifier bertipe string atau integer.',
        );
      }
    }
  } else if (field.items !== undefined) {
    issues.error('ITEMS_INVALID', `${path}.items`, 'Sub-field hanya untuk tipe object[].');
  }

  if (field.pseudonym && !PSEUDONYM_TYPES.has(field.type)) {
    issues.error(
      'PSEUDONYM_TYPE',
      `${path}.pseudonym`,
      'Pseudonim hanya untuk identifier bertipe string atau integer.',
    );
  }
  if (field.classification === 'CONFIDENTIAL') {
    issues.error(
      'CLASSIFICATION_FORBIDDEN',
      `${path}.classification`,
      'Field Rahasia tidak dibuka lewat API (SDD §8.3); keluarkan dari deskriptor.',
    );
  }
  if (field.personal_data && field.classification === 'PUBLIC') {
    issues.error(
      'PERSONAL_DATA_PUBLIC',
      `${path}.classification`,
      'Data pribadi tidak boleh berklasifikasi PUBLIC.',
    );
  }
  if (field.null_values !== undefined && !field.nullable) {
    issues.error(
      'NULL_VALUES_NOT_NULLABLE',
      `${path}.null_values`,
      'null_values mengubah nilai menjadi null; tandai field nullable: true.',
    );
  }
}

function checkAccess(
  issues: IssueList,
  resource: ResourceDescriptor,
  section: 'bounds' | 'filters',
): void {
  for (const [attribute, access] of Object.entries(resource[section])) {
    const path = `${section}.${attribute}`;
    const field = resource.fields[access.field];
    if (!field) {
      issues.error(
        'UNKNOWN_FIELD',
        `${path}.field`,
        `Field "${access.field}" tidak ada di fields.`,
      );
      continue;
    }
    if (field.pseudonym) {
      issues.error(
        'PSEUDONYM_FILTER',
        `${path}.field`,
        `Field berpseudonim "${access.field}" tidak dapat dipakai sebagai ${section === 'bounds' ? 'batas' : 'filter'}: nilainya tidak dapat diterjemahkan balik ke sumber.`,
      );
    }
    const allowed = operatorsForType(field.type);
    for (const op of access.ops) {
      if (!allowed.includes(op)) {
        issues.error(
          'OPERATOR_NOT_SUPPORTED',
          `${path}.ops`,
          `Operator ${op} tidak berlaku untuk tipe ${field.type} (boleh: ${allowed.join(', ') || 'tidak ada'}).`,
        );
      } else if (resource.strategy === 'http' && !resource.source.query[access.field]?.[op]) {
        issues.error(
          'QUERY_MAPPING_MISSING',
          `source.query.${access.field}.${op}`,
          `Operator ${op} pada "${access.field}" tidak dipetakan ke parameter query sumber.`,
        );
      }
    }
  }
}

function checkWhere(issues: IssueList, predicates: readonly WherePredicate[]): void {
  predicates.forEach((predicate, index) => {
    const path = `source.where.${index}`;
    const hasValue = predicate.value !== undefined;
    const isArray = Array.isArray(predicate.value);
    let valid: boolean;
    switch (predicate.op) {
      case 'is_null':
      case 'is_not_null':
        valid = !hasValue;
        break;
      case 'in':
        valid = isArray;
        break;
      case 'eq':
      case 'ne':
        valid = hasValue && !isArray;
        break;
    }
    if (!valid) {
      issues.error(
        'WHERE_INVALID',
        path,
        `Operator ${predicate.op} ${predicate.op === 'in' ? 'membutuhkan daftar nilai' : predicate.op.startsWith('is_') ? 'tidak memakai nilai' : 'membutuhkan satu nilai'}.`,
      );
    }
  });
}

function checkCatalog(issues: IssueList, resource: ResourceDescriptor): void {
  const contract = findResource(resource.resource);
  if (!contract) {
    issues.warning(
      'CATALOG_RESOURCE_UNKNOWN',
      'resource',
      `Resource "${resource.resource}" belum ada di katalog kontrak; kecocokan kontrak tidak diperiksa.`,
    );
    return;
  }
  const contractFields = new Map(contract.fields.map((field) => [field.name, field]));
  for (const name of contractFields.keys()) {
    if (!resource.fields[name]) {
      issues.error(
        'CATALOG_FIELD_MISSING',
        `fields.${name}`,
        `Field kontrak "${name}" tidak dipetakan; record kanonik tidak lengkap.`,
      );
    }
  }
  for (const [name, field] of Object.entries(resource.fields)) {
    const expected = contractFields.get(name);
    if (!expected) {
      issues.error(
        'CATALOG_FIELD_UNKNOWN',
        `fields.${name}`,
        `Field "${name}" tidak ada di kontrak ${resource.resource} ${contract.contractVersion}.`,
      );
      continue;
    }
    const actual = outputType(field);
    if (actual !== expected.dataType) {
      issues.error(
        'CATALOG_MISMATCH',
        `fields.${name}.type`,
        `Tipe keluaran ${actual}, kontrak ${expected.dataType}.`,
      );
    }
    if (field.classification !== expected.classification) {
      issues.error(
        'CATALOG_MISMATCH',
        `fields.${name}.classification`,
        `Klasifikasi ${field.classification}, kontrak ${expected.classification}.`,
      );
    }
    if (field.personal_data !== expected.isPersonalData) {
      issues.error(
        'CATALOG_MISMATCH',
        `fields.${name}.personal_data`,
        `personal_data ${String(field.personal_data)}, kontrak ${String(expected.isPersonalData)}.`,
      );
    }
  }
  for (const constraint of contract.constraintAttributes) {
    const bound = resource.bounds[constraint.attribute];
    const missing = constraint.operators.filter((op) => !bound?.ops.includes(op));
    if (missing.length > 0) {
      issues.error(
        'CATALOG_BOUND_MISSING',
        `bounds.${constraint.attribute}`,
        `Atribut batas kontrak "${constraint.attribute}" tanpa operator ${missing.join(', ')}; grant dengan batas itu tidak dapat ditegakkan di sumber.`,
      );
    }
  }
}

/** Aturan lintas field untuk satu deskriptor resource yang sudah lolos skema. */
export function validateResource(
  loaded: Loaded<ResourceDescriptor>,
  connections: ReadonlyMap<string, ConnectionDescriptor>,
  options: ValidateOptions = {},
): DescriptorIssue[] {
  const resource = loaded.descriptor;
  const issues = new IssueList(loaded.file);

  const connection = connections.get(resource.connection);
  if (!connection) {
    issues.error(
      'UNKNOWN_CONNECTION',
      'connection',
      `Koneksi "${resource.connection}" tidak terdaftar.`,
    );
  } else {
    const sqlConnection = (SQL_KINDS as readonly string[]).includes(connection.kind);
    if (isSqlStrategy(resource.strategy) !== sqlConnection) {
      issues.error(
        'STRATEGY_CONNECTION_MISMATCH',
        'connection',
        `Strategi ${resource.strategy} tidak dapat memakai koneksi ${connection.kind}.`,
      );
    }
  }

  const fieldEntries = Object.entries(resource.fields);
  if (fieldEntries.length === 0 || fieldEntries.length > MAX_FIELDS) {
    issues.error('FIELDS_EMPTY', 'fields', `Jumlah field harus 1–${MAX_FIELDS}.`);
  }
  for (const [name, field] of fieldEntries) checkField(issues, resource, name, field);

  const seenKeys = new Set<string>();
  resource.key.forEach((name, index) => {
    const field = resource.fields[name];
    if (!field) {
      issues.error('UNKNOWN_FIELD', `key.${index}`, `Field kunci "${name}" tidak ada di fields.`);
    } else if (field.nullable || !KEY_TYPES.has(field.type) || seenKeys.has(name)) {
      issues.error(
        'KEY_FIELD_INVALID',
        `key.${index}`,
        `Field kunci "${name}" harus unik dalam kunci, tidak nullable, dan bertipe string, integer, date, atau datetime.`,
      );
    }
    seenKeys.add(name);
  });

  checkAccess(issues, resource, 'bounds');
  for (const [attribute, access] of Object.entries(resource.bounds)) {
    // Constraint Guard memeriksa ulang record lewat nama atribut grant; atribut yang namanya beda
    // dari field tidak pernah ada di record sehingga semua record terbuang.
    if (attribute !== access.field) {
      issues.error(
        'BOUND_ATTRIBUTE_MISMATCH',
        `bounds.${attribute}.field`,
        `Atribut batas "${attribute}" harus memetakan field bernama sama, bukan "${access.field}".`,
      );
    }
  }
  checkAccess(issues, resource, 'filters');

  const { limits } = resource;
  if (limits.page_size_default > limits.page_size_max) {
    issues.error(
      'PAGE_SIZE',
      'limits.page_size_default',
      'page_size_default melebihi page_size_max.',
    );
  }

  if (resource.strategy === 'http') {
    for (const name of Object.keys(resource.source.query)) {
      if (!resource.fields[name]) {
        issues.error(
          'UNKNOWN_FIELD',
          `source.query.${name}`,
          `Field "${name}" tidak ada di fields.`,
        );
      }
    }
    if (limits.page_size_max > resource.source.pagination.size_max) {
      issues.error(
        'PAGE_SIZE',
        'limits.page_size_max',
        `page_size_max melebihi ukuran halaman maksimum sumber (${resource.source.pagination.size_max}).`,
      );
    }
    for (const param of Object.keys(resource.source.static_query)) {
      if (SECRET_LIKE.test(param)) {
        issues.error(
          'SECRET_LITERAL',
          `source.static_query.${param}`,
          'Parameter mirip rahasia; pakai auth api_key dengan value_env di koneksi.',
        );
      }
    }
  } else {
    checkWhere(issues, resource.source.where);
    if (
      connection &&
      connection.kind !== 'http' &&
      limits.statement_timeout_ms !== undefined &&
      limits.statement_timeout_ms > connection.statement_timeout_ms
    ) {
      issues.error(
        'TIMEOUT_EXCEEDS_CONNECTION',
        'limits.statement_timeout_ms',
        `Melebihi batas koneksi ${connection.id} (${connection.statement_timeout_ms} ms).`,
      );
    }
    if (
      resource.strategy === 'replica' &&
      resource.replica.max_staleness_s < resource.replica.refresh_interval_s
    ) {
      issues.error(
        'REPLICA_STALENESS',
        'replica.max_staleness_s',
        'max_staleness_s lebih kecil dari refresh_interval_s; replika selalu dianggap basi.',
      );
    }
  }

  if (options.catalog !== false) checkCatalog(issues, resource);
  return issues.items;
}

function pseudonymUses(
  resource: ResourceDescriptor,
): { path: string; prefix: string; key: string }[] {
  const uses: { path: string; prefix: string; key: string }[] = [];
  for (const [name, field] of Object.entries(resource.fields)) {
    if (field.pseudonym) uses.push({ path: `fields.${name}.pseudonym`, ...field.pseudonym });
    for (const [itemName, item] of Object.entries(field.items ?? {})) {
      if (item.pseudonym) {
        uses.push({ path: `fields.${name}.items.${itemName}.pseudonym`, ...item.pseudonym });
      }
    }
  }
  return uses;
}

/** Aturan seluruh kumpulan: id unik, rujukan koneksi, dan konsistensi pseudonim lintas resource. */
export function validateDescriptorSet(
  set: DescriptorSet,
  options: ValidateOptions = {},
): DescriptorIssue[] {
  const issues: DescriptorIssue[] = [];
  const connections = new Map<string, ConnectionDescriptor>();
  for (const { file, descriptor } of set.connections) {
    if (connections.has(descriptor.id)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_ID',
        file,
        path: 'connections',
        message: `Id koneksi "${descriptor.id}" ganda.`,
      });
    }
    connections.set(descriptor.id, descriptor);
  }

  const resourceIds = new Set<string>();
  const prefixes = new Map<string, { key: string; file: string }>();
  for (const loaded of set.resources) {
    const { file, descriptor } = loaded;
    if (resourceIds.has(descriptor.id)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_ID',
        file,
        path: 'id',
        message: `Id deskriptor "${descriptor.id}" ganda.`,
      });
    }
    resourceIds.add(descriptor.id);
    issues.push(...validateResource(loaded, connections, options));

    for (const use of pseudonymUses(descriptor)) {
      const known = prefixes.get(use.prefix);
      if (known && known.key !== use.key) {
        issues.push({
          severity: 'error',
          code: 'PSEUDONYM_KEY_CONFLICT',
          file,
          path: use.path,
          message: `Awalan "${use.prefix}" memakai kunci ${use.key}, padahal ${known.file} memakai ${known.key}; identifier yang sama akan menghasilkan pseudonim berbeda.`,
        });
      } else if (!known) {
        prefixes.set(use.prefix, { key: use.key, file });
      }
    }
  }
  return issues;
}
