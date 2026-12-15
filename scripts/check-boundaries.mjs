#!/usr/bin/env node
// Penegak batas impor ADR-010: hanya Management API dan Worker yang boleh menyentuh basis data
// control plane. Data Service tidak boleh punya jalur ke PostgreSQL control plane (ADR-002), baik
// lewat dependensi package.json maupun impor di kode. Driver basis data sistem sumber (pg, mysql2)
// hanya boleh dibawa paket mesin adapter @apihub/source-engine (ADR-015 §5 butir 6).
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const DB_MODULES = ['@apihub/db', '@prisma/client', '@prisma/adapter-pg', 'prisma'];
const DB_ALLOWED = new Set(['@apihub/db', '@apihub/management-api', '@apihub/worker']);
const DRIVER_MODULES = ['pg', 'mysql2'];
const DRIVER_ALLOWED = new Set([...DB_ALLOWED, '@apihub/source-engine']);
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

function matches(modules, specifier) {
  return modules.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/** Alasan modul dilarang untuk paket `name`, atau null bila boleh. */
function forbidden(name, specifier) {
  if (!DB_ALLOWED.has(name) && matches(DB_MODULES, specifier)) {
    return 'hanya Management API dan Worker (ADR-010)';
  }
  if (!DRIVER_ALLOWED.has(name) && matches(DRIVER_MODULES, specifier)) {
    return 'driver sumber hanya di @apihub/source-engine (ADR-015)';
  }
  return null;
}

const violations = [];
for (const dir of workspaceDirs()) {
  const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const name = manifest.name;
  const isPackage = relative(root, dir).startsWith(`packages${sep}`);
  for (const field of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    for (const dependency of Object.keys(manifest[field] ?? {})) {
      const reason = forbidden(name, dependency);
      if (reason) violations.push(`${name}: ${field} memuat ${dependency} (${reason}).`);
    }
  }
  for (const file of sourceFiles(dir)) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(IMPORT_PATTERN)) {
      const specifier = match[1];
      const location = relative(root, file);
      const reason = forbidden(name, specifier);
      if (reason)
        violations.push(`${location}: impor ${specifier} dilarang di ${name} (${reason}).`);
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
