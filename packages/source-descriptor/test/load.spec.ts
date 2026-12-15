import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_DESCRIPTOR_BYTES,
  loadDescriptorDirectory,
  parseConnectionFile,
  parseResourceFile,
  parseYaml,
} from '../src/index.js';

const PILOT_DIR = fileURLToPath(new URL('../../../infra/pilot/descriptors', import.meta.url));

const CONNECTIONS_YAML = `version: 1
connections:
  - id: simpeg-view
    kind: postgresql
    host: simpeg-mock
    port: 5432
    database: simpeg
    username_env: SOURCE_SIMPEG_VIEW_USER
    password_env: SOURCE_SIMPEG_VIEW_PASSWORD
    tls: disable
    timezone: Asia/Jakarta
`;

const RESOURCE_YAML = `version: 1
id: lecturers-s3
resource: lecturers
connection: simpeg-view
strategy: sql_view
source: { schema: apihub, relation: v_dosen }
key: [lecturer_id]
fields:
  lecturer_id: { source: nidn, type: string, classification: INTERNAL, personal_data: true }
  rank:
    source: jabatan
    type: enum
    classification: INTERNAL
    values: { 1: assistant_lecturer, N: lecturer }
limits: { page_size_default: 20, page_size_max: 100 }
`;

const temporary: string[] = [];

function makeDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'apihub-descriptor-'));
  temporary.push(dir);
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  return dir;
}

afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('parseYaml', () => {
  it('YAML 1.2: yes/N tetap string dan kunci numerik menjadi string', () => {
    const parsed = parseYaml('a: yes\nb: N\nvalues: { 1: satu }\n', 'x.yaml');
    expect(parsed).toEqual({ ok: true, value: { a: 'yes', b: 'N', values: { '1': 'satu' } } });
  });

  it('kunci ganda ditolak dengan lokasi baris', () => {
    const parsed = parseYaml('a: 1\na: 2\n', 'x.yaml');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.issues[0]).toMatchObject({ code: 'YAML_SYNTAX', file: 'x.yaml' });
      expect(parsed.issues[0]!.path).toMatch(/^baris 2/);
    }
  });

  it('alias ditolak', () => {
    const parsed = parseYaml('a: &x { b: 1 }\nc: *x\n', 'x.yaml');
    expect(parsed).toMatchObject({ ok: false, issues: [{ code: 'YAML_SYNTAX' }] });
  });

  it('sintaks rusak ditolak', () => {
    expect(parseYaml('a: [1, 2\n', 'x.yaml').ok).toBe(false);
  });
});

describe('parse berkas', () => {
  it('berkas koneksi sah', () => {
    const parsed = parseConnectionFile(CONNECTIONS_YAML, 'connections.yaml');
    expect(parsed.ok && parsed.value[0]).toMatchObject({ id: 'simpeg-view', pool_max: 5 });
  });

  it('berkas koneksi dengan sandi literal ditolak skema', () => {
    const parsed = parseConnectionFile(
      CONNECTIONS_YAML.replace('tls: disable', 'tls: disable\n    password: rahasia'),
      'connections.yaml',
    );
    expect(parsed).toMatchObject({
      ok: false,
      issues: [{ code: 'SCHEMA', path: 'connections.0' }],
    });
  });

  it('berkas koneksi dengan YAML rusak', () => {
    expect(parseConnectionFile('version: [\n', 'c.yaml')).toMatchObject({
      ok: false,
      issues: [{ code: 'YAML_SYNTAX' }],
    });
  });

  it('berkas resource sah dan rusak', () => {
    const parsed = parseResourceFile(RESOURCE_YAML, 'r.yaml');
    expect(parsed.ok && parsed.value.fields.rank?.values).toEqual({
      '1': 'assistant_lecturer',
      N: 'lecturer',
    });
    expect(parseResourceFile('id: [\n', 'r.yaml').ok).toBe(false);
    expect(parseResourceFile('version: 1\n', 'r.yaml')).toMatchObject({
      ok: false,
      issues: [{ code: 'SCHEMA' }],
    });
  });
});

describe('loadDescriptorDirectory', () => {
  it('deskriptor pilot di repositori valid (hanya peringatan resource di luar katalog)', () => {
    const { set, issues } = loadDescriptorDirectory(PILOT_DIR);
    expect(issues.filter((item) => item.severity === 'error')).toEqual([]);
    expect(new Set(issues.map((item) => item.code))).toEqual(new Set(['CATALOG_RESOURCE_UNKNOWN']));
    expect(set.connections.map((item) => item.descriptor.id).sort()).toEqual([
      'siakad-table',
      'siakad-view',
      'simpeg-view',
      'vendor-publikasi',
    ]);
    expect(set.resources.map((item) => item.descriptor.id).sort()).toEqual([
      'lecturers-s3',
      'publications-s2',
      'students-s3',
      'students-s4',
      'students-s5',
    ]);
    expect(set.resources.map((item) => item.file)).toContain('resources/students.s4.yaml');
  });

  it('memuat direktori sementara dan mengabaikan berkas non-YAML', () => {
    const dir = makeDir({
      'connections.yaml': CONNECTIONS_YAML,
      'resources/lecturers.yaml': RESOURCE_YAML,
      'resources/CATATAN.md': '# bukan deskriptor',
    });
    const { set, issues } = loadDescriptorDirectory(dir);
    expect(set.resources).toHaveLength(1);
    expect(issues.map((item) => item.code)).toEqual(['CATALOG_RESOURCE_UNKNOWN']);
  });

  it('mengumpulkan semua galat: koneksi hilang, resource rusak, berkas terlalu besar', () => {
    const dir = makeDir({
      'resources/rusak.yaml': 'id: [\n',
      'resources/besar.yml': `# ${'x'.repeat(MAX_DESCRIPTOR_BYTES)}\n`,
      'resources/lecturers.yaml': RESOURCE_YAML,
    });
    const { issues } = loadDescriptorDirectory(dir);
    const codes = issues.map((item) => item.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'FILE_UNREADABLE',
        'YAML_SYNTAX',
        'FILE_TOO_LARGE',
        'UNKNOWN_CONNECTION',
      ]),
    );
    expect(issues.find((item) => item.code === 'FILE_UNREADABLE')?.file).toBe('connections.yaml');
  });

  it('koneksi tidak sah dan direktori resources hilang', () => {
    const dir = makeDir({ 'connections.yaml': 'version: 1\nconnections: []\n' });
    const { issues } = loadDescriptorDirectory(dir, { baseDir: join(dir, '..') });
    expect(issues.map((item) => item.code)).toEqual(['SCHEMA', 'FILE_UNREADABLE']);
    expect(issues[1]!.file).toMatch(/\/resources$/);
  });
});
