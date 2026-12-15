#!/usr/bin/env node
// Pemeriksa kebijakan Compose untuk semua mode (SDD §10.3, §10.4, §10.6); dipakai CI dan doctor.
// Berkas Compose dirender `docker compose config` dengan semua profil dan berkas env contoh, lalu:
//   1. Setiap service memakai restart: unless-stopped. Satu-satunya pengecualian adalah job
//      sekali jalan `migrate` (restart: "no", label apihub.one-shot=true): ia harus berhenti
//      setelah migrasi + seed selesai agar dependensi service_completed_successfully terpenuhi.
//      unless-stopped akan menjalankannya ulang tanpa henti; on-failure akan mengulang migrasi
//      yang gagal tanpa batas dan menyamarkan deploy yang gagal (deploy harus berhenti dan gagal).
//   2. Port host hanya di-bind ke 127.0.0.1, kecuali gateway APISIX (APIHUB_GATEWAY_BIND).
//      PostgreSQL dan Valkey tidak dipublikasikan sama sekali di demo dan prod.
//   3. Setiap service: no-new-privileges, cap_drop ALL, dan batas memori.
//   4. Nama project apihub-<mode>; nama container apihub-<mode>-<service>.
import { execFileSync } from 'node:child_process';

const MODES = ['dev', 'demo', 'prod', 'ci', 'poc', 'pilot'];
const PROFILES = ['data', 'keycloak', 'gateway', 'app', 'mock', 'obs', 'poc', 'pilot'];
const ONE_SHOT = new Set(['migrate']);
const GATEWAY = 'apisix';
const UNPUBLISHED = { demo: ['postgres', 'valkey'], prod: ['postgres', 'valkey'] };

function renderCompose(mode) {
  const envFiles = [mode === 'demo' ? '.env.demo.example' : '.env.example'];
  // Sumber tiruan pilot ADR-015 punya rahasia sendiri (PILOT_*, SOURCE_*).
  if (mode === 'pilot') envFiles.push('infra/pilot/pilot.env.example');
  const args = [
    'compose',
    '-f',
    'infra/compose/compose.yaml',
    '-f',
    `infra/compose/compose.${mode}.yaml`,
    ...envFiles.flatMap((file) => ['--env-file', file]),
    ...PROFILES.flatMap((profile) => ['--profile', profile]),
    'config',
    '--format',
    'json',
  ];
  try {
    const output = execFileSync('docker', args, {
      env: { ...process.env, APIHUB_MODE: mode },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    });
    return JSON.parse(output);
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    console.error(`✖ [${mode}] docker compose config gagal: ${detail}`);
    process.exit(1);
  }
}

function checkMode(mode) {
  const config = renderCompose(mode);
  const problems = [];
  const expectedProject = `apihub-${mode}`;
  if (config.name !== expectedProject)
    problems.push(`nama project "${config.name}", seharusnya ${expectedProject}`);

  for (const [name, service] of Object.entries(config.services ?? {})) {
    const where = `${name}`;
    const restart = service.restart ?? '(tidak diatur)';
    if (ONE_SHOT.has(name)) {
      if (restart !== 'no')
        problems.push(`${where}: job sekali jalan harus restart "no", tertulis ${restart}`);
      if (service.labels?.['apihub.one-shot'] !== 'true')
        problems.push(`${where}: label apihub.one-shot=true wajib`);
    } else {
      if (restart !== 'unless-stopped')
        problems.push(`${where}: restart ${restart}, wajib unless-stopped`);
      if (service.labels?.['apihub.one-shot'] !== undefined) {
        problems.push(
          `${where}: label apihub.one-shot hanya untuk service yang terdaftar sebagai job sekali jalan`,
        );
      }
    }

    const expectedContainer = `${expectedProject}-${name}`;
    if (service.container_name !== expectedContainer) {
      problems.push(
        `${where}: container_name ${service.container_name ?? '(kosong)'}, seharusnya ${expectedContainer}`,
      );
    }

    if (!(service.security_opt ?? []).includes('no-new-privileges:true')) {
      problems.push(`${where}: security_opt no-new-privileges:true wajib`);
    }
    if (!(service.cap_drop ?? []).includes('ALL')) problems.push(`${where}: cap_drop ALL wajib`);
    if (service.mem_limit === undefined) problems.push(`${where}: mem_limit wajib`);

    for (const port of service.ports ?? []) {
      const hostIp = port.host_ip ?? '0.0.0.0';
      const label = `${hostIp}:${port.published}->${port.target}`;
      if ((UNPUBLISHED[mode] ?? []).includes(name)) {
        problems.push(`${where}: port ${label} tidak boleh dipublikasikan di mode ${mode}`);
      } else if (name !== GATEWAY && hostIp !== '127.0.0.1') {
        problems.push(`${where}: port ${label} harus di-bind ke 127.0.0.1`);
      }
    }
  }
  return problems;
}

let failed = false;
for (const mode of MODES) {
  const problems = checkMode(mode);
  if (problems.length === 0) {
    console.log(`✔ [${mode}] kebijakan Compose terpenuhi`);
    continue;
  }
  failed = true;
  for (const problem of problems) console.error(`✖ [${mode}] ${problem}`);
}
process.exit(failed ? 1 : 0);
