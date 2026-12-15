import { describe, expect, it } from 'vitest';
import {
  connectionSchema,
  operatorsForType,
  outputType,
  resourceSchema,
  validateDescriptorSet,
  type ConnectionDescriptor,
  type DescriptorIssue,
  type ResourceDescriptor,
  type ValidateOptions,
} from '../src/index.js';

type Raw = Record<string, unknown>;

const CONNECTIONS: Raw[] = [
  {
    id: 'siakad-view',
    kind: 'mysql',
    host: 'siakad-mock',
    port: 3306,
    database: 'apihub_integrasi',
    username_env: 'SOURCE_SIAKAD_VIEW_USER',
    password_env: 'SOURCE_SIAKAD_VIEW_PASSWORD',
    tls: 'disable',
    timezone: 'Asia/Jakarta',
    statement_timeout_ms: 3000,
  },
  {
    id: 'vendor',
    kind: 'http',
    base_url: 'http://vendor-mock:3000',
    auth: { type: 'api_key', in: 'header', name: 'X-Api-Key', value_env: 'SOURCE_VENDOR_KEY' },
  },
];

function sqlResource(): Raw {
  return {
    version: 1,
    id: 'students-s3',
    resource: 'students',
    connection: 'siakad-view',
    strategy: 'sql_view',
    source: { relation: 'v_mahasiswa' },
    key: ['student_id'],
    fields: {
      student_id: {
        source: 'nim',
        type: 'string',
        classification: 'INTERNAL',
        personal_data: true,
        pseudonym: { prefix: 'stu', key: 'academic' },
      },
      organization_id: { source: 'kode_prodi', type: 'string', classification: 'INTERNAL' },
      intake_year: { source: 'angkatan', type: 'integer', classification: 'INTERNAL' },
      status: {
        source: 'status_mhs',
        type: 'enum',
        classification: 'INTERNAL',
        values: { A: 'active', L: 'graduated' },
      },
      graduation_date: {
        source: 'tgl_lulus',
        type: 'date',
        nullable: true,
        classification: 'INTERNAL',
      },
    },
    bounds: {
      organization_id: { field: 'organization_id', ops: ['in'] },
      intake_year: { field: 'intake_year', ops: ['eq', 'gte', 'lte'] },
    },
    filters: { status: { field: 'status', ops: ['eq', 'in'] } },
    limits: { page_size_default: 20, page_size_max: 100, statement_timeout_ms: 2000 },
  };
}

/** Resource http yang memenuhi kontrak katalog `publications`. */
function httpResource(): Raw {
  return {
    version: 1,
    id: 'publications-s2',
    resource: 'publications',
    connection: 'vendor',
    strategy: 'http',
    source: {
      path: '/api/v2/publikasi',
      items_path: 'data',
      pagination: {
        type: 'page',
        page_param: 'halaman',
        size_param: 'per_halaman',
        size_max: 100,
      },
      query: {
        organization_ids: { in: { param: 'unit', style: 'comma' } },
        publication_year: { eq: { param: 'tahun' }, gte: { param: 'dari' }, lte: { param: 'ke' } },
      },
    },
    key: ['publication_id'],
    fields: {
      publication_id: {
        source: 'id',
        type: 'string',
        classification: 'PUBLIC',
        pseudonym: { prefix: 'pub', key: 'publication' },
      },
      title: { source: 'judul', type: 'string', classification: 'PUBLIC' },
      publication_type: {
        source: 'jenis',
        type: 'enum',
        classification: 'PUBLIC',
        values: { artikel: 'journal_article', lain: 'other' },
      },
      publication_year: { source: 'tahun', type: 'integer', classification: 'PUBLIC' },
      venue_name: { source: 'terbitan', type: 'string', nullable: true, classification: 'PUBLIC' },
      doi: { source: 'doi', type: 'string', nullable: true, classification: 'PUBLIC' },
      url: { source: 'tautan', type: 'string', nullable: true, classification: 'PUBLIC' },
      indexing: { source: 'indeks', type: 'string[]', classification: 'PUBLIC' },
      authors: {
        source: 'penulis',
        type: 'object[]',
        classification: 'INTERNAL',
        personal_data: true,
        items: {
          display_name: { source: 'nama', type: 'string' },
          lecturer_id: {
            source: 'nidn',
            type: 'string',
            nullable: true,
            pseudonym: { prefix: 'lec', key: 'employee' },
          },
          is_internal: { source: 'internal', type: 'boolean' },
        },
      },
      organization_ids: { source: 'unit', type: 'string[]', classification: 'INTERNAL' },
      updated_at: { source: 'meta.diubah', type: 'datetime', classification: 'INTERNAL' },
    },
    bounds: {
      organization_ids: { field: 'organization_ids', ops: ['in'] },
      publication_year: { field: 'publication_year', ops: ['eq', 'gte', 'lte'] },
    },
    limits: { page_size_default: 20, page_size_max: 100 },
  };
}

function fields(raw: Raw): Record<string, Raw> {
  return raw.fields as Record<string, Raw>;
}

function source(raw: Raw): Raw {
  return raw.source as Raw;
}

function schemaIssues(raw: Raw): DescriptorIssue[] {
  const parsed = resourceSchema.safeParse(raw);
  if (parsed.success) return [];
  return parsed.error.issues.map((problem) => ({
    severity: 'error',
    code: 'SCHEMA',
    file: 'r.yaml',
    path: problem.path.join('.'),
    message: problem.message,
  }));
}

function check(
  resources: Raw[],
  options: ValidateOptions = {},
  connections: Raw[] = CONNECTIONS,
): DescriptorIssue[] {
  const parsedResources: { file: string; descriptor: ResourceDescriptor }[] = [];
  const schemaProblems: DescriptorIssue[] = [];
  resources.forEach((raw, index) => {
    const parsed = resourceSchema.safeParse(raw);
    if (parsed.success) parsedResources.push({ file: `r${index}.yaml`, descriptor: parsed.data });
    else schemaProblems.push(...schemaIssues(raw));
  });
  if (schemaProblems.length > 0) return schemaProblems;
  return validateDescriptorSet(
    {
      connections: connections.map((raw) => ({
        file: 'connections.yaml',
        descriptor: connectionSchema.parse(raw) as ConnectionDescriptor,
      })),
      resources: parsedResources,
    },
    options,
  );
}

function errorCodes(issues: DescriptorIssue[]): string[] {
  return issues.filter((item) => item.severity === 'error').map((item) => item.code);
}

describe('deskriptor sah', () => {
  it('resource SQL di luar katalog hanya menghasilkan peringatan katalog', () => {
    const issues = check([sqlResource()]);
    expect(errorCodes(issues)).toEqual([]);
    expect(issues).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'CATALOG_RESOURCE_UNKNOWN' }),
    ]);
  });

  it('resource http yang cocok dengan kontrak publications lolos tanpa issue', () => {
    expect(check([httpResource()])).toEqual([]);
  });

  it('catalog: false melewatkan pemeriksaan katalog', () => {
    expect(check([sqlResource()], { catalog: false })).toEqual([]);
  });

  it('awalan pseudonim yang sama dengan kunci yang sama di dua resource diterima', () => {
    const other = sqlResource();
    other.id = 'students-s4';
    expect(errorCodes(check([sqlResource(), other]))).toEqual([]);
  });
});

describe('deskriptor salah tertangkap (K-7)', () => {
  const cases: [string, () => Raw[], string][] = [
    [
      'koneksi tidak terdaftar',
      () => [{ ...sqlResource(), connection: 'tidak-ada' }],
      'UNKNOWN_CONNECTION',
    ],
    [
      'strategi SQL memakai koneksi http',
      () => [{ ...sqlResource(), connection: 'vendor' }],
      'STRATEGY_CONNECTION_MISMATCH',
    ],
    [
      'strategi http memakai koneksi SQL',
      () => [{ ...httpResource(), connection: 'siakad-view' }],
      'STRATEGY_CONNECTION_MISMATCH',
    ],
    [
      'tanpa field',
      () => [{ ...sqlResource(), fields: {}, key: ['x'], bounds: {}, filters: {} }],
      'FIELDS_EMPTY',
    ],
    [
      'kolom sumber berisi sisipan SQL',
      () => {
        const raw = sqlResource();
        fields(raw).intake_year!.source = 'angkatan; DROP TABLE mhs';
        return [raw];
      },
      'SOURCE_INVALID',
    ],
    [
      'jalur JSON tidak sah',
      () => {
        const raw = httpResource();
        fields(raw).title!.source = 'judul..x';
        return [raw];
      },
      'SOURCE_INVALID',
    ],
    [
      'larik di strategi SQL',
      () => {
        const raw = sqlResource();
        fields(raw).tags = { source: 'tags', type: 'string[]', classification: 'INTERNAL' };
        return [raw];
      },
      'ARRAY_TYPE_STRATEGY',
    ],
    [
      'enum tanpa peta nilai',
      () => {
        const raw = sqlResource();
        delete fields(raw).status!.values;
        return [raw];
      },
      'ENUM_VALUES_REQUIRED',
    ],
    [
      'peta nilai pada field non-enum',
      () => {
        const raw = sqlResource();
        fields(raw).organization_id!.values = { 1: 'TRIN' };
        return [raw];
      },
      'ENUM_VALUES_FORBIDDEN',
    ],
    [
      'peta enum tidak bijektif',
      () => {
        const raw = sqlResource();
        fields(raw).status!.values = { A: 'active', X: 'active' };
        return [raw];
      },
      'ENUM_NOT_BIJECTIVE',
    ],
    [
      'object[] tanpa sub-field',
      () => {
        const raw = httpResource();
        delete fields(raw).authors!.items;
        return [raw];
      },
      'ITEMS_INVALID',
    ],
    [
      'sub-field pada field skalar',
      () => {
        const raw = httpResource();
        fields(raw).title!.items = { a: { source: 'a', type: 'string' } };
        return [raw];
      },
      'ITEMS_INVALID',
    ],
    [
      'jalur sub-field tidak sah',
      () => {
        const raw = httpResource();
        const items = fields(raw).authors!.items as Record<string, Raw>;
        items.display_name!.source = '1nama';
        return [raw];
      },
      'SOURCE_INVALID',
    ],
    [
      'pseudonim pada sub-field boolean',
      () => {
        const raw = httpResource();
        const items = fields(raw).authors!.items as Record<string, Raw>;
        items.is_internal!.pseudonym = { prefix: 'lec', key: 'employee' };
        return [raw];
      },
      'PSEUDONYM_TYPE',
    ],
    [
      'pseudonim pada field tanggal',
      () => {
        const raw = sqlResource();
        fields(raw).graduation_date!.pseudonym = { prefix: 'grd', key: 'academic' };
        return [raw];
      },
      'PSEUDONYM_TYPE',
    ],
    [
      'batas pada field berpseudonim',
      () => {
        const raw = sqlResource();
        raw.bounds = { student_id: { field: 'student_id', ops: ['eq'] } };
        return [raw];
      },
      'PSEUDONYM_FILTER',
    ],
    [
      'atribut batas berbeda nama dari field',
      () => {
        const raw = sqlResource();
        raw.bounds = { unit: { field: 'organization_id', ops: ['in'] } };
        return [raw];
      },
      'BOUND_ATTRIBUTE_MISMATCH',
    ],
    [
      'field CONFIDENTIAL',
      () => {
        const raw = sqlResource();
        fields(raw).nik = { source: 'nik', type: 'string', classification: 'CONFIDENTIAL' };
        return [raw];
      },
      'CLASSIFICATION_FORBIDDEN',
    ],
    [
      'data pribadi berklasifikasi PUBLIC',
      () => {
        const raw = sqlResource();
        fields(raw).name = {
          source: 'nama',
          type: 'string',
          classification: 'PUBLIC',
          personal_data: true,
        };
        return [raw];
      },
      'PERSONAL_DATA_PUBLIC',
    ],
    [
      'null_values pada field tidak nullable',
      () => {
        const raw = sqlResource();
        fields(raw).intake_year!.null_values = ['0'];
        return [raw];
      },
      'NULL_VALUES_NOT_NULLABLE',
    ],
    ['kunci nullable', () => [{ ...sqlResource(), key: ['graduation_date'] }], 'KEY_FIELD_INVALID'],
    ['kunci enum', () => [{ ...sqlResource(), key: ['status'] }], 'KEY_FIELD_INVALID'],
    [
      'kunci ganda',
      () => [{ ...sqlResource(), key: ['student_id', 'student_id'] }],
      'KEY_FIELD_INVALID',
    ],
    ['kunci tidak ada', () => [{ ...sqlResource(), key: ['nim'] }], 'UNKNOWN_FIELD'],
    [
      'operator rentang pada string',
      () => {
        const raw = sqlResource();
        raw.bounds = { organization_id: { field: 'organization_id', ops: ['gte'] } };
        return [raw];
      },
      'OPERATOR_NOT_SUPPORTED',
    ],
    [
      'filter ke field tidak ada',
      () => {
        const raw = sqlResource();
        raw.filters = { nik: { field: 'nik', ops: ['eq'] } };
        return [raw];
      },
      'UNKNOWN_FIELD',
    ],
    [
      'batas http tanpa parameter query',
      () => {
        const raw = httpResource();
        source(raw).query = { organization_ids: { in: { param: 'unit' } } };
        return [raw];
      },
      'QUERY_MAPPING_MISSING',
    ],
    [
      'peta query ke field tidak ada',
      () => {
        const raw = httpResource();
        (source(raw).query as Raw).penulis_id = { eq: { param: 'x' } };
        return [raw];
      },
      'UNKNOWN_FIELD',
    ],
    [
      'ukuran halaman bawaan melebihi maksimum',
      () => [{ ...sqlResource(), limits: { page_size_default: 200, page_size_max: 100 } }],
      'PAGE_SIZE',
    ],
    [
      'ukuran halaman melebihi batas sumber http',
      () => {
        const raw = httpResource();
        (source(raw).pagination as Raw).size_max = 50;
        return [raw];
      },
      'PAGE_SIZE',
    ],
    [
      'batas waktu kueri melebihi batas koneksi',
      () => [
        {
          ...sqlResource(),
          limits: { page_size_default: 20, page_size_max: 100, statement_timeout_ms: 4000 },
        },
      ],
      'TIMEOUT_EXCEEDS_CONNECTION',
    ],
    [
      'is_null dengan nilai',
      () => {
        const raw = sqlResource();
        raw.strategy = 'sql_table';
        raw.source = {
          relation: 'mhs',
          where: [{ column: 'is_deleted', op: 'is_null', value: 0 }],
        };
        return [raw];
      },
      'WHERE_INVALID',
    ],
    [
      'in tanpa daftar',
      () => {
        const raw = sqlResource();
        raw.source = { relation: 'mhs', where: [{ column: 'status', op: 'in', value: 'A' }] };
        return [raw];
      },
      'WHERE_INVALID',
    ],
    [
      'eq dengan daftar',
      () => {
        const raw = sqlResource();
        raw.source = { relation: 'mhs', where: [{ column: 'status', op: 'eq', value: ['A'] }] };
        return [raw];
      },
      'WHERE_INVALID',
    ],
    [
      'replika lebih basi dari intervalnya',
      () => [
        {
          ...sqlResource(),
          strategy: 'replica',
          replica: { refresh_interval_s: 600, max_staleness_s: 300 },
        },
      ],
      'REPLICA_STALENESS',
    ],
    [
      'rahasia di static_query',
      () => {
        const raw = httpResource();
        source(raw).static_query = { api_key: 'abc' };
        return [raw];
      },
      'SECRET_LITERAL',
    ],
    [
      'field kontrak hilang',
      () => {
        const raw = httpResource();
        delete fields(raw).doi;
        return [raw];
      },
      'CATALOG_FIELD_MISSING',
    ],
    [
      'field di luar kontrak',
      () => {
        const raw = httpResource();
        fields(raw).abstract = { source: 'abstrak', type: 'string', classification: 'PUBLIC' };
        return [raw];
      },
      'CATALOG_FIELD_UNKNOWN',
    ],
    [
      'tipe berbeda dari kontrak',
      () => {
        const raw = httpResource();
        fields(raw).publication_year!.type = 'number';
        return [raw];
      },
      'CATALOG_MISMATCH',
    ],
    [
      'klasifikasi berbeda dari kontrak',
      () => {
        const raw = httpResource();
        fields(raw).updated_at!.classification = 'PUBLIC';
        return [raw];
      },
      'CATALOG_MISMATCH',
    ],
    [
      'penanda data pribadi berbeda dari kontrak',
      () => {
        const raw = httpResource();
        fields(raw).title!.personal_data = true;
        fields(raw).title!.classification = 'INTERNAL';
        return [raw];
      },
      'CATALOG_MISMATCH',
    ],
    [
      'atribut batas kontrak tidak didukung',
      () => {
        const raw = httpResource();
        raw.bounds = { organization_ids: { field: 'organization_ids', ops: ['in'] } };
        return [raw];
      },
      'CATALOG_BOUND_MISSING',
    ],
    ['id deskriptor ganda', () => [sqlResource(), sqlResource()], 'DUPLICATE_ID'],
    [
      'awalan pseudonim dengan kunci berbeda',
      () => {
        const other = httpResource();
        const items = fields(other).authors!.items as Record<string, Raw>;
        items.lecturer_id!.pseudonym = { prefix: 'stu', key: 'employee' };
        return [sqlResource(), other];
      },
      'PSEUDONYM_KEY_CONFLICT',
    ],
  ];

  it.each(cases)('%s', (_name, build, code) => {
    expect(errorCodes(check(build()))).toContain(code);
  });

  it('id koneksi ganda', () => {
    const issues = check([sqlResource()], {}, [...CONNECTIONS, CONNECTIONS[0]!]);
    expect(errorCodes(issues)).toContain('DUPLICATE_ID');
  });

  it('predikat where yang sah tidak menghasilkan galat', () => {
    const raw = sqlResource();
    raw.strategy = 'sql_table';
    raw.source = {
      relation: 'mhs',
      where: [
        { column: 'is_deleted', op: 'eq', value: 0 },
        { column: 'status_mhs', op: 'ne', value: 'X' },
        { column: 'id_prodi', op: 'in', value: [1, 2] },
        { column: 'tgl_hapus', op: 'is_null' },
      ],
    };
    expect(errorCodes(check([raw]))).toEqual([]);
  });
});

describe('skema menolak bentuk berbahaya', () => {
  const connectionCases: [string, Raw][] = [
    ['sandi literal', { ...CONNECTIONS[0], password: 'rahasia' }],
    ['env di luar awalan SOURCE_', { ...CONNECTIONS[0], password_env: 'CURSOR_HMAC_KEY' }],
    ['zona waktu tidak dikenal', { ...CONNECTIONS[0], timezone: 'Mars/Olympus' }],
    ['host berisi skema URL', { ...CONNECTIONS[0], host: 'mysql://siakad' }],
    ['kredensial di base_url', { ...CONNECTIONS[1], base_url: 'http://u:p@vendor:3000' }],
    ['query di base_url', { ...CONNECTIONS[1], base_url: 'http://vendor:3000/?key=abc' }],
    ['protokol selain http(s)', { ...CONNECTIONS[1], base_url: 'ftp://vendor/' }],
    ['batas waktu di atas 5 detik', { ...CONNECTIONS[0], statement_timeout_ms: 30_000 }],
  ];

  it.each(connectionCases)('koneksi: %s', (_name, raw) => {
    expect(connectionSchema.safeParse(raw).success).toBe(false);
  });

  it('koneksi sah diberi nilai bawaan', () => {
    const parsed = connectionSchema.parse({ ...CONNECTIONS[0], statement_timeout_ms: undefined });
    expect(parsed).toMatchObject({ pool_max: 5, statement_timeout_ms: 3000 });
  });

  const resourceCases: [string, (raw: Raw) => void][] = [
    ['strategi tidak dikenal', (raw) => (raw.strategy = 'graphql')],
    ['nama relasi berisi kutip', (raw) => (source(raw).relation = 'mhs"')],
    ['nama field kanonik huruf besar', (raw) => (fields(raw).Nama = fields(raw).intake_year!)],
    ['kunci tak dikenal', (raw) => (raw.sql = 'SELECT * FROM mhs')],
    [
      'operator tak dikenal',
      (raw) => (raw.filters = { status: { field: 'status', ops: ['like'] } }),
    ],
    [
      'nilai enum kanonik dengan spasi',
      (raw) => (fields(raw).status!.values = { A: 'sedang aktif' }),
    ],
    ['versi tidak dikenal', (raw) => (raw.version = 2)],
    [
      'jalur http relatif',
      (raw) =>
        Object.assign(raw, httpResource(), {
          source: { ...source(httpResource()), path: '../admin' },
        }),
    ],
  ];

  it.each(resourceCases)('resource: %s', (_name, mutate) => {
    const raw = sqlResource();
    mutate(raw);
    expect(resourceSchema.safeParse(raw).success).toBe(false);
  });
});

describe('utilitas tipe', () => {
  it('operator per tipe', () => {
    expect(operatorsForType('string')).toEqual(['eq', 'in']);
    expect(operatorsForType('datetime')).toEqual(['eq', 'in', 'gte', 'lte']);
    expect(operatorsForType('object[]')).toEqual([]);
  });

  it('field berpseudonim keluar sebagai string', () => {
    expect(outputType({ type: 'integer', pseudonym: { prefix: 'stu', key: 'academic' } })).toBe(
      'string',
    );
    expect(outputType({ type: 'integer' })).toBe('integer');
  });
});
