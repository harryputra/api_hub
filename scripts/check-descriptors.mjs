#!/usr/bin/env node
// Validasi deskriptor sistem sumber ADR-015 (kriteria K-7: deskriptor salah tertangkap di CI,
// bukan saat runtime). Memakai paket @apihub/source-descriptor hasil build (pnpm build:packages).
//
//   node scripts/check-descriptors.mjs [direktori ...]   bawaan: infra/pilot/descriptors
//
// Keluar 1 bila ada galat; peringatan (misalnya resource belum di katalog kontrak) dicetak saja.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const entry = `${root}packages/source-descriptor/dist/index.js`;
if (!existsSync(entry)) {
  console.error(
    '✖ packages/source-descriptor belum dibangun: jalankan pnpm build:packages lebih dulu.',
  );
  process.exit(1);
}
const { loadDescriptorDirectory } = await import(pathToFileURL(entry).href);

const dirs = process.argv.slice(2);
if (dirs.length === 0) dirs.push('infra/pilot/descriptors');

let errors = 0;
for (const dir of dirs) {
  const absolute = resolve(root, dir);
  const { set, issues } = loadDescriptorDirectory(absolute, { baseDir: root });
  for (const item of issues) {
    const mark = item.severity === 'error' ? '✖' : '⚠';
    const where = item.path ? `${item.file} [${item.path}]` : item.file;
    const line = `${mark} ${where} ${item.code}: ${item.message}`;
    if (item.severity === 'error') console.error(line);
    else console.log(line);
  }
  const failed = issues.filter((item) => item.severity === 'error').length;
  errors += failed;
  const summary = `${set.connections.length} koneksi, ${set.resources.length} resource`;
  if (failed === 0) console.log(`✔ ${dir}: ${summary} valid`);
  else console.error(`✖ ${dir}: ${failed} galat (${summary} terbaca)`);
}
process.exit(errors > 0 ? 1 : 0);
