import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseDocument } from 'yaml';
import type { z } from 'zod';
import {
  connectionFileSchema,
  resourceSchema,
  type ConnectionDescriptor,
  type ResourceDescriptor,
} from './schema.js';
import {
  validateDescriptorSet,
  type DescriptorIssue,
  type DescriptorSet,
  type Loaded,
  type ValidateOptions,
} from './validate.js';

/** Deskriptor ditulis tangan; berkas lebih besar dari ini hampir pasti salah tempel. */
export const MAX_DESCRIPTOR_BYTES = 256 * 1024;
export const CONNECTIONS_FILE = 'connections.yaml';
export const RESOURCES_DIR = 'resources';

type Parsed<T> = { ok: true; value: T } | { ok: false; issues: DescriptorIssue[] };

function issue(file: string, code: DescriptorIssue['code'], path: string, message: string) {
  return { severity: 'error', code, file, path, message } satisfies DescriptorIssue;
}

/**
 * YAML 1.2 skema core: `yes`/`no`/`Y`/`N` tetap string, kunci ganda ditolak, semua kunci dibaca
 * sebagai string (kode enum numerik seperti `1:` aman), merge key dan alias dilarang agar isi
 * deskriptor terbaca apa adanya saat review.
 */
export function parseYaml(text: string, file: string): Parsed<unknown> {
  const document = parseDocument(text, {
    version: '1.2',
    schema: 'core',
    uniqueKeys: true,
    stringKeys: true,
    merge: false,
    prettyErrors: true,
  });
  const problems = [...document.errors, ...document.warnings];
  if (problems.length > 0) {
    return {
      ok: false,
      issues: problems.map((problem) => {
        const position = problem.linePos?.[0];
        const where = position ? `baris ${position.line}, kolom ${position.col}` : '';
        return issue(file, 'YAML_SYNTAX', where, problem.message.split('\n')[0] ?? problem.code);
      }),
    };
  }
  try {
    return { ok: true, value: document.toJS({ maxAliasCount: 0 }) };
  } catch (error) {
    return {
      ok: false,
      issues: [issue(file, 'YAML_SYNTAX', '', (error as Error).message)],
    };
  }
}

function fromSchema<T>(schema: z.ZodType<T>, value: unknown, file: string): Parsed<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((problem) =>
      issue(file, 'SCHEMA', problem.path.map(String).join('.'), problem.message),
    ),
  };
}

export function parseConnectionFile(text: string, file: string): Parsed<ConnectionDescriptor[]> {
  const yaml = parseYaml(text, file);
  if (!yaml.ok) return yaml;
  const parsed = fromSchema(connectionFileSchema, yaml.value, file);
  return parsed.ok ? { ok: true, value: parsed.value.connections } : parsed;
}

export function parseResourceFile(text: string, file: string): Parsed<ResourceDescriptor> {
  const yaml = parseYaml(text, file);
  if (!yaml.ok) return yaml;
  return fromSchema(resourceSchema, yaml.value, file);
}

function readText(path: string, file: string): Parsed<string> {
  try {
    const size = statSync(path).size;
    if (size > MAX_DESCRIPTOR_BYTES) {
      return {
        ok: false,
        issues: [
          issue(
            file,
            'FILE_TOO_LARGE',
            '',
            `Ukuran ${size} byte melebihi ${MAX_DESCRIPTOR_BYTES}.`,
          ),
        ],
      };
    }
    return { ok: true, value: readFileSync(path, 'utf8') };
  } catch (error) {
    return { ok: false, issues: [issue(file, 'FILE_UNREADABLE', '', (error as Error).message)] };
  }
}

export interface LoadResult {
  readonly set: DescriptorSet;
  readonly issues: readonly DescriptorIssue[];
}

/**
 * Memuat `<dir>/connections.yaml` dan `<dir>/resources/*.yaml`, lalu menjalankan validasi
 * kumpulan. Nama berkas di issue relatif terhadap `baseDir` (bawaan: `dir`).
 */
export function loadDescriptorDirectory(
  dir: string,
  options: ValidateOptions & { readonly baseDir?: string } = {},
): LoadResult {
  const base = options.baseDir ?? dir;
  const display = (path: string) => relative(base, path).split('\\').join('/');
  const issues: DescriptorIssue[] = [];
  const connections: Loaded<ConnectionDescriptor>[] = [];
  const resources: Loaded<ResourceDescriptor>[] = [];

  const connectionsPath = join(dir, CONNECTIONS_FILE);
  const connectionsText = readText(connectionsPath, display(connectionsPath));
  if (connectionsText.ok) {
    const parsed = parseConnectionFile(connectionsText.value, display(connectionsPath));
    if (parsed.ok) {
      for (const descriptor of parsed.value) {
        connections.push({ file: display(connectionsPath), descriptor });
      }
    } else {
      issues.push(...parsed.issues);
    }
  } else {
    issues.push(...connectionsText.issues);
  }

  const resourcesDir = join(dir, RESOURCES_DIR);
  let names: string[] = [];
  try {
    names = readdirSync(resourcesDir)
      .filter((name) => /\.ya?ml$/.test(name))
      .sort();
  } catch (error) {
    issues.push(issue(display(resourcesDir), 'FILE_UNREADABLE', '', (error as Error).message));
  }
  for (const name of names) {
    const path = join(resourcesDir, name);
    const file = display(path);
    const text = readText(path, file);
    if (!text.ok) {
      issues.push(...text.issues);
      continue;
    }
    const parsed = parseResourceFile(text.value, file);
    if (parsed.ok) resources.push({ file, descriptor: parsed.value });
    else issues.push(...parsed.issues);
  }

  const set: DescriptorSet = { connections, resources };
  issues.push(...validateDescriptorSet(set, options));
  return { set, issues };
}
