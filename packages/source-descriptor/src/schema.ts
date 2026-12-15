import {
  CLASSIFICATIONS,
  CONSTRAINT_OPERATORS,
  DOMAINS,
  type ClassificationCode,
  type DomainCode,
} from '@apihub/contracts';
import { z } from 'zod';

/**
 * Format deskriptor ADR-015. Deskriptor hanya memetakan sumber ke kontrak resource; keamanan
 * (guard, proyeksi field, kueri berparameter, hanya-baca, audit) tetap di kode mesin. Skema di
 * sini memeriksa bentuk; aturan lintas field ada di validate.ts.
 */
export const DESCRIPTOR_VERSION = 1;

/**
 * Nama skema, relasi, dan kolom SQL. Mesin menyisipkannya sebagai pengenal ber-kutip; pola ini
 * memastikan tidak ada karakter kutip, titik, atau spasi yang dapat mengubah struktur kueri.
 */
export const SQL_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/**
 * Kredensial hanya dirujuk lewat nama env berawalan SOURCE_. Awalan ini membatasi deskriptor
 * agar tidak dapat mengirim rahasia lain milik Data Service (kunci pseudonim, sandi Redis) ke host
 * sumber sebagai "sandi".
 */
export const SOURCE_ENV_PATTERN = /^SOURCE_[A-Z0-9_]{1,120}$/;
export const DESCRIPTOR_ID_PATTERN = /^[a-z][a-z0-9-]{1,62}$/;
/** Sama dengan pola nama field API (`packages/contracts`). */
export const CANONICAL_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
/** Jalur properti JSON bertitik, misalnya `data.items` atau `penulis.nama`. */
export const JSON_PATH_PATTERN =
  /^[A-Za-z_][A-Za-z0-9_]{0,63}(?:\.[A-Za-z_][A-Za-z0-9_]{0,63}){0,7}$/;
export const ENUM_VALUE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const PSEUDONYM_PREFIX_PATTERN = /^[a-z]{2,8}$/;
const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const HTTP_PARAM_PATTERN = /^[A-Za-z0-9_.[\]-]{1,64}$/;
const HTTP_PATH_PATTERN = /^\/(?:[A-Za-z0-9._~-]+\/?)*$/;

export const FIELD_TYPES = [
  'string',
  'integer',
  'number',
  'boolean',
  'date',
  'datetime',
  'enum',
  'string[]',
  'object[]',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const SCALAR_TYPES = ['string', 'integer', 'number', 'boolean', 'date', 'datetime'] as const;
export type ScalarType = (typeof SCALAR_TYPES)[number];

export const STRATEGIES = ['sql_view', 'sql_table', 'replica', 'http'] as const;
export type Strategy = (typeof STRATEGIES)[number];

export const SQL_KINDS = ['postgresql', 'mysql'] as const;
export type SqlKind = (typeof SQL_KINDS)[number];

const CLASSIFICATION_CODES = CLASSIFICATIONS.map((item) => item.code) as [
  ClassificationCode,
  ...ClassificationCode[],
];
const DOMAIN_CODES = DOMAINS.map((item) => item.code) as [DomainCode, ...DomainCode[]];

const descriptorId = z.string().regex(DESCRIPTOR_ID_PATTERN);
const canonicalName = z.string().regex(CANONICAL_NAME_PATTERN);
const sqlIdentifier = z.string().regex(SQL_IDENTIFIER_PATTERN);
const sourceEnv = z.string().regex(SOURCE_ENV_PATTERN);
const description = z.string().max(500).optional();

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------ koneksi

const sqlConnectionSchema = z.strictObject({
  id: descriptorId,
  kind: z.enum(SQL_KINDS),
  description,
  host: z.string().regex(HOSTNAME_PATTERN),
  port: z.number().int().min(1).max(65535),
  database: sqlIdentifier,
  username_env: sourceEnv,
  password_env: sourceEnv,
  /** `disable` hanya untuk sumber tiruan di jaringan Docker lokal; produksi `verify-full`. */
  tls: z.enum(['disable', 'require', 'verify-full']),
  /** Zona waktu kolom tanggal-waktu tanpa zona di sumber (DATETIME MySQL, `timestamp`). */
  timezone: z.string().max(64).refine(isTimeZone, 'Zona waktu IANA tidak dikenal.'),
  pool_max: z.number().int().min(1).max(20).default(5),
  statement_timeout_ms: z.number().int().min(100).max(5000).default(3000),
});

const httpAuthSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('none') }),
  z.strictObject({
    type: z.literal('api_key'),
    in: z.enum(['header', 'query']),
    name: z.string().regex(HTTP_PARAM_PATTERN),
    value_env: sourceEnv,
  }),
  z.strictObject({ type: z.literal('bearer'), token_env: sourceEnv }),
]);

const httpConnectionSchema = z.strictObject({
  id: descriptorId,
  kind: z.literal('http'),
  description,
  base_url: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .refine((value) => {
      const url = new URL(value);
      return url.username === '' && url.password === '' && url.search === '' && url.hash === '';
    }, 'base_url tidak boleh memuat kredensial, query, atau fragmen.'),
  auth: httpAuthSchema,
  timeout_ms: z.number().int().min(100).max(5000).default(3000),
  rate_limit_per_second: z.number().positive().max(1000).optional(),
});

export const connectionSchema = z.discriminatedUnion('kind', [
  sqlConnectionSchema,
  httpConnectionSchema,
]);

export const connectionFileSchema = z.strictObject({
  version: z.literal(DESCRIPTOR_VERSION),
  connections: z.array(connectionSchema).min(1).max(100),
});

export type SqlConnectionDescriptor = z.infer<typeof sqlConnectionSchema>;
export type HttpConnectionDescriptor = z.infer<typeof httpConnectionSchema>;
export type ConnectionDescriptor = z.infer<typeof connectionSchema>;

// ------------------------------------------------------------------------ field

const pseudonymSchema = z.strictObject({
  /** Awalan identifier publik, misalnya `lec` menghasilkan `lec_<20 karakter base32>`. */
  prefix: z.string().regex(PSEUDONYM_PREFIX_PATTERN),
  /** Domain kunci HMAC (ADR-008), misalnya `employee` memakai PSEUDONYM_KEY_EMPLOYEE. */
  key: z.enum(DOMAIN_CODES),
});

const itemFieldSchema = z.strictObject({
  source: z.string().min(1).max(256),
  type: z.enum(SCALAR_TYPES),
  nullable: z.boolean().default(false),
  pseudonym: pseudonymSchema.optional(),
});

const fieldSchema = z.strictObject({
  /** Kolom SQL (pengenal aman) atau jalur JSON untuk strategi http. */
  source: z.string().min(1).max(256),
  type: z.enum(FIELD_TYPES),
  classification: z.enum(CLASSIFICATION_CODES),
  personal_data: z.boolean().default(false),
  nullable: z.boolean().default(false),
  /** Nilai sumber yang berarti kosong, misalnya `0000-00-00` atau `-` di sistem lama. */
  null_values: z.array(z.string().max(64)).max(10).optional(),
  /** Peta kode sumber ke nilai kanonik untuk tipe enum. Kode tak terdaftar = record dibuang. */
  values: z.record(z.string().min(1).max(128), z.string().regex(ENUM_VALUE_PATTERN)).optional(),
  pseudonym: pseudonymSchema.optional(),
  /** Sub-field untuk tipe object[] (satu tingkat, skalar). */
  items: z.record(canonicalName, itemFieldSchema).optional(),
});

export type FieldDescriptor = z.infer<typeof fieldSchema>;
export type ItemFieldDescriptor = z.infer<typeof itemFieldSchema>;

const accessSchema = z.strictObject({
  field: canonicalName,
  ops: z.array(z.enum(CONSTRAINT_OPERATORS)).min(1).max(CONSTRAINT_OPERATORS.length),
});

const limitsSchema = z.strictObject({
  page_size_default: z.number().int().min(1).max(1000),
  page_size_max: z.number().int().min(1).max(1000),
  /** Batas waktu kueri per resource; tidak boleh melebihi batas koneksi (dicek validate.ts). */
  statement_timeout_ms: z.number().int().min(100).max(5000).optional(),
});

// ------------------------------------------------------------------------ sumber

const WHERE_OPERATORS = ['eq', 'ne', 'in', 'is_null', 'is_not_null'] as const;
const whereValue = z.union([z.string().max(256), z.number(), z.boolean()]);

const wherePredicateSchema = z.strictObject({
  column: sqlIdentifier,
  op: z.enum(WHERE_OPERATORS),
  value: z.union([whereValue, z.array(whereValue).min(1).max(50)]).optional(),
});

export type WherePredicate = z.infer<typeof wherePredicateSchema>;

const sqlSourceSchema = z.strictObject({
  schema: sqlIdentifier.optional(),
  relation: sqlIdentifier,
  /** Predikat tetap yang selalu ditambahkan mesin (misalnya baris terhapus lunak). */
  where: z.array(wherePredicateSchema).max(10).default([]),
});

const paginationSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('page'),
    page_param: z.string().regex(HTTP_PARAM_PATTERN),
    size_param: z.string().regex(HTTP_PARAM_PATTERN),
    first_page: z.union([z.literal(0), z.literal(1)]).default(1),
    size_max: z.number().int().min(1).max(1000),
  }),
  z.strictObject({
    type: z.literal('offset'),
    offset_param: z.string().regex(HTTP_PARAM_PATTERN),
    limit_param: z.string().regex(HTTP_PARAM_PATTERN),
    size_max: z.number().int().min(1).max(1000),
  }),
  z.strictObject({
    type: z.literal('cursor'),
    cursor_param: z.string().regex(HTTP_PARAM_PATTERN),
    size_param: z.string().regex(HTTP_PARAM_PATTERN),
    next_cursor_path: z.string().regex(JSON_PATH_PATTERN),
    size_max: z.number().int().min(1).max(1000),
  }),
]);

const queryParamSchema = z.strictObject({
  param: z.string().regex(HTTP_PARAM_PATTERN),
  /** Cara mengirim banyak nilai untuk operator `in`. */
  style: z.enum(['repeat', 'comma']).optional(),
});

const httpSourceSchema = z.strictObject({
  path: z.string().max(512).regex(HTTP_PATH_PATTERN),
  items_path: z.string().regex(JSON_PATH_PATTERN),
  pagination: paginationSchema,
  /** Peta field kanonik dan operator ke parameter query sumber, untuk batas dan filter. */
  query: z
    .record(canonicalName, z.partialRecord(z.enum(CONSTRAINT_OPERATORS), queryParamSchema))
    .default({}),
  static_query: z.record(z.string().regex(HTTP_PARAM_PATTERN), z.string().max(256)).default({}),
});

const replicaSchema = z.strictObject({
  refresh_interval_s: z.number().int().min(60).max(86_400),
  /** Umur maksimum salinan sebelum resource dianggap basi (alert dan 503). */
  max_staleness_s: z.number().int().min(60).max(172_800),
});

// ------------------------------------------------------------------------ resource

const resourceBase = {
  version: z.literal(DESCRIPTOR_VERSION),
  id: descriptorId,
  resource: canonicalName,
  description,
  connection: descriptorId,
  key: z.array(canonicalName).min(1).max(3),
  fields: z.record(canonicalName, fieldSchema),
  bounds: z.record(canonicalName, accessSchema).default({}),
  filters: z.record(canonicalName, accessSchema).default({}),
  limits: limitsSchema,
};

export const resourceSchema = z.discriminatedUnion('strategy', [
  z.strictObject({ ...resourceBase, strategy: z.literal('sql_view'), source: sqlSourceSchema }),
  z.strictObject({ ...resourceBase, strategy: z.literal('sql_table'), source: sqlSourceSchema }),
  z.strictObject({
    ...resourceBase,
    strategy: z.literal('replica'),
    source: sqlSourceSchema,
    replica: replicaSchema,
  }),
  z.strictObject({ ...resourceBase, strategy: z.literal('http'), source: httpSourceSchema }),
]);

export type ResourceDescriptor = z.infer<typeof resourceSchema>;
export type SqlResourceDescriptor = Extract<
  ResourceDescriptor,
  { strategy: 'sql_view' | 'sql_table' | 'replica' }
>;
export type HttpResourceDescriptor = Extract<ResourceDescriptor, { strategy: 'http' }>;
