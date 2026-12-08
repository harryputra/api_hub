/**
 * Katalog API sebagai kode: satu sumber untuk metadata endpoint Data Service, pembangkit rute
 * APISIX, dan seed esensial katalog di PostgreSQL (SDD §4 prinsip 5–6, RT-06).
 *
 * Field dan klasifikasi resource `publications` adalah draf data contract (SDD §7.3) yang harus
 * disetujui Data Owner Publication sebelum R1.
 */

export const CLASSIFICATIONS = [
  { code: 'PUBLIC', name: 'Publik', rank: 1 },
  { code: 'INTERNAL', name: 'Internal', rank: 2 },
  { code: 'RESTRICTED', name: 'Terbatas', rank: 3 },
  { code: 'CONFIDENTIAL', name: 'Rahasia', rank: 4 },
] as const;

export type ClassificationCode = (typeof CLASSIFICATIONS)[number]['code'];

export const DOMAINS = [
  { code: 'publication', name: 'Publikasi' },
  { code: 'employee', name: 'Kepegawaian' },
  { code: 'academic', name: 'Akademik' },
  { code: 'finance', name: 'Keuangan' },
  { code: 'research', name: 'Penelitian' },
] as const;

export type DomainCode = (typeof DOMAINS)[number]['code'];

export const CONSTRAINT_OPERATORS = ['eq', 'in', 'gte', 'lte'] as const;
export type ConstraintOperator = (typeof CONSTRAINT_OPERATORS)[number];

export type FieldDataType = 'string' | 'integer' | 'datetime' | 'enum' | 'string[]' | 'object[]';

export interface FieldDefinition {
  readonly name: string;
  readonly dataType: FieldDataType;
  readonly classification: ClassificationCode;
  readonly isPersonalData: boolean;
  readonly isIdentifier: boolean;
}

export interface ConstraintAttributeDefinition {
  readonly attribute: string;
  /** `string[]`: atribut berbentuk larik pada record; `in` berarti cocok bila beririsan. */
  readonly dataType: 'string' | 'integer' | 'string[]';
  readonly operators: readonly ConstraintOperator[];
}

export interface ResourceDefinition {
  readonly code: string;
  readonly product: string;
  readonly contractVersion: string;
  readonly fields: readonly FieldDefinition[];
  readonly constraintAttributes: readonly ConstraintAttributeDefinition[];
}

export interface ScopeDefinition {
  readonly code: string;
  readonly riskLevel: 'low' | 'medium' | 'high';
}

export interface ProductDefinition {
  readonly code: string;
  readonly domain: DomainCode;
  readonly name: string;
  readonly classification: ClassificationCode;
  readonly lifecycleStatus: 'draft' | 'published' | 'deprecated' | 'retired';
  readonly versions: readonly { readonly version: string; readonly openapiPath: string }[];
  readonly scopes: readonly ScopeDefinition[];
}

export interface DataEndpointDefinition {
  readonly operationId: string;
  readonly method: 'GET';
  /** Jalur publik di hostname data, juga jalur rute APISIX. */
  readonly path: string;
  readonly product: string;
  readonly version: string;
  readonly resource: string;
  readonly requiredScopes: readonly string[];
  readonly defaultPageSize: number;
  readonly maxPageSize: number;
}

export const PRODUCTS: readonly ProductDefinition[] = [
  {
    code: 'publication-records',
    domain: 'publication',
    name: 'Rekaman publikasi',
    classification: 'INTERNAL',
    lifecycleStatus: 'published',
    versions: [
      { version: 'v1', openapiPath: 'packages/contracts/openapi/publication-records.v1.yaml' },
    ],
    scopes: [{ code: 'publication.records.read', riskLevel: 'low' }],
  },
];

export const RESOURCES: readonly ResourceDefinition[] = [
  {
    code: 'publications',
    product: 'publication-records',
    contractVersion: '0.1-draft',
    fields: [
      {
        name: 'publication_id',
        dataType: 'string',
        classification: 'PUBLIC',
        isPersonalData: false,
        isIdentifier: true,
      },
      {
        name: 'title',
        dataType: 'string',
        classification: 'PUBLIC',
        isPersonalData: false,
        isIdentifier: false,
      },
      {
        name: 'publication_type',
        dataType: 'enum',
        classification: 'PUBLIC',
        isPersonalData: false,
        isIdentifier: false,
      },
      {
        name: 'publication_year',
        dataType: 'integer',
        classification: 'PUBLIC',
        isPersonalData: false,
        isIdentifier: false,
      },
      {
        name: 'venue_name',
        dataType: 'string',
        classification: 'PUBLIC',
        isPersonalData: false,
        isIdentifier: false,
      },
      {
        name: 'doi',
        dataType: 'string',
        classification: 'PUBLIC',
        isPersonalData: false,
        isIdentifier: false,
      },
      {
        name: 'url',
        dataType: 'string',
        classification: 'PUBLIC',
        isPersonalData: false,
        isIdentifier: false,
      },
      {
        name: 'indexing',
        dataType: 'string[]',
        classification: 'PUBLIC',
        isPersonalData: false,
        isIdentifier: false,
      },
      {
        name: 'authors',
        dataType: 'object[]',
        classification: 'INTERNAL',
        isPersonalData: true,
        isIdentifier: false,
      },
      {
        name: 'organization_ids',
        dataType: 'string[]',
        classification: 'INTERNAL',
        isPersonalData: false,
        isIdentifier: false,
      },
      {
        name: 'updated_at',
        dataType: 'datetime',
        classification: 'INTERNAL',
        isPersonalData: false,
        isIdentifier: false,
      },
    ],
    constraintAttributes: [
      { attribute: 'organization_ids', dataType: 'string[]', operators: ['in'] },
      { attribute: 'publication_year', dataType: 'integer', operators: ['eq', 'gte', 'lte'] },
    ],
  },
];

export const DATA_ENDPOINTS = {
  listPublications: {
    operationId: 'listPublications',
    method: 'GET',
    path: '/api/v1/publications',
    product: 'publication-records',
    version: 'v1',
    resource: 'publications',
    requiredScopes: ['publication.records.read'],
    defaultPageSize: 20,
    maxPageSize: 100,
  },
} as const satisfies Record<string, DataEndpointDefinition>;

export type DataOperationId = keyof typeof DATA_ENDPOINTS;

export function findResource(code: string): ResourceDefinition | undefined {
  return RESOURCES.find((resource) => resource.code === code);
}

export function findProduct(code: string): ProductDefinition | undefined {
  return PRODUCTS.find((product) => product.code === code);
}

/** Nama field resource menurut urutan katalog. Field di luar daftar ini tidak pernah keluar. */
export function catalogFieldNames(resourceCode: string): readonly string[] {
  const resource = findResource(resourceCode);
  return resource ? resource.fields.map((field) => field.name) : [];
}

export function allScopeCodes(): readonly string[] {
  return PRODUCTS.flatMap((product) => product.scopes.map((scope) => scope.code));
}
