#!/usr/bin/env node
// Penegak batas impor ADR-010: hanya Management API dan Worker yang boleh menyentuh basis data
// control plane. Data Service tidak boleh punya jalur ke PostgreSQL (ADR-002), baik lewat
// dependensi package.json maupun impor di kode.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const DB_MODULES = ['@apihub/db', '@prisma/client', '@prisma/adapter-pg', 'pg', 'prisma'];
const DB_ALLOWED = new Set(['@apihub/db', '@apihub/management-api', '@apihub/worker']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', 'generated', '.turbo']);
const SOURCE_EXT = /\.(?:[cm]?[jt]s)$/;
const IMPORT_PATTERN =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm;

function workspaceDirs() {
  const dirs = [];
  for (const group of ['apps', 'packages', 'tests']) {
    const base = join(root, group);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) {
      const dir = join(base, name);
      if (existsSync(join(dir, 'package.json'))) dirs.push(dir);
    }
  }
  return dirs;
}

function* sourceFiles(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    const stats = statSync(path);
    if (stats.isDirectory()) yield* sourceFiles(path);
    else if (SOURCE_EXT.test(name)) yield path;
  }
}

function isDbModule(specifier) {
  return DB_MODULES.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

const violations = [];
for (const dir of workspaceDirs()) {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const name = manifest.name;
  const isPackage = relative(root, dir).startsWith(`packages${sep}`);
  if (!DB_ALLOWED.has(name)) {
    for (const field of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      for (const dependency of Object.keys(manifest[field] ?? {})) {
        if (isDbModule(dependency)) {
          violations.push(
            `${name}: ${field} memuat ${dependency} (hanya Management API dan Worker).`,
          );
        }
      }
    }
  }
  for (const file of sourceFiles(dir)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(IMPORT_PATTERN)) {
      const specifier = match[1];
      const location = relative(root, file);
      if (!DB_ALLOWED.has(name) && isDbModule(specifier)) {
        violations.push(`${location}: impor ${specifier} dilarang di ${name} (ADR-010).`);
      }
      if (isPackage && specifier.startsWith('.') && /(^|\/)apps\//.test(specifier)) {
        violations.push(
          `${location}: pustaka bersama tidak boleh mengimpor kode apps/ (${specifier}).`,
        );
      }
      if (
        specifier.startsWith('.') &&
        specifier.split('/').filter((part) => part === '..').length >= 3
      ) {
        violations.push(
          `${location}: impor relatif lintas workspace (${specifier}); pakai nama paket.`,
        );
      }
    }
  }
}

if (violations.length > 0) {
  console.error('Pelanggaran batas impor ADR-010:');
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}
console.log(`Batas impor ADR-010 terpenuhi (${workspaceDirs().length} workspace diperiksa).`);
