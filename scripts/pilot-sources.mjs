#!/usr/bin/env node
// Sumber tiruan pilot ADR-015 (docs/poc/ADR-015-rencana-pilot.md §4, §9): stack apihub-pilot
// berisi siakad-mock (MySQL 8.4, skema lama), simpeg-mock (PostgreSQL 17, skema rapi), dan
// vendor-mock (REST gaya vendor dari image mock-source, MOCK_MODE=vendor).
//
//   pnpm pilot:sources up         bangun vendor-mock lalu naikkan ketiga sumber (tanpa paket
//                                 integrasi siakad, kondisi S4)
//   pnpm pilot:sources integrasi  pasang paket integrasi siakad: view, index, user view (S3, S5)
//   pnpm pilot:sources status     jumlah baris, keberadaan view, dan uji hak akses user API Hub
//   pnpm pilot:sources down       bongkar stack beserta volumenya (data dibangkitkan ulang saat up)
//
// Rahasia dibuat acak sekali di .poc/pilot/ (di-gitignore) dan tidak pernah ditulis ke argumen
// perintah: skrip di dalam container membaca sandi dari environment container itu sendiri.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const WORK = join(root, '.poc', 'pilot');
const BASE_ENV = join(WORK, '.env.pilot');
const SOURCES_ENV = join(WORK, 'sources.env');
const PROJECT = 'apihub-pilot';
const SIAKAD = `${PROJECT}-siakad-mock`;
const SIMPEG = `${PROJECT}-simpeg-mock`;
const VENDOR = `${PROJECT}-vendor-mock`;
const VENDOR_URL = 'http://127.0.0.1:18588/api/v2/publikasi?per_halaman=1';

const composeEnv = {
  ...process.env,
  APIHUB_MODE: 'pilot',
  COMPOSE_PROJECT_NAME: PROJECT,
  COMPOSE_PROFILES: 'pilot',
};

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
  if (result.error) fail(`${command} gagal dijalankan: ${result.error.message}`);
  return result;
}

function mustRun(command, args, options) {
  const result = run(command, args, options);
  if (result.status !== 0) {
    const output = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim().slice(-1500);
    fail(`${command} ${args.slice(0, 4).join(' ')} gagal (kode ${result.status}):\n${output}`);
  }
  return result;
}

function compose(args, options = {}) {
  return mustRun(
    'docker',
    [
      'compose',
      '-f',
      'infra/compose/compose.yaml',
      '-f',
      'infra/compose/compose.pilot.yaml',
      '--env-file',
      BASE_ENV,
      '--env-file',
      SOURCES_ENV,
      ...args,
    ],
    { env: composeEnv, ...options },
  );
}

function prepareEnv() {
  mkdirSync(WORK, { recursive: true });
  // Compose dasar menginterpolasi semua service walau hanya profil pilot yang naik.
  mustRun('node', ['infra/runner/runner.mjs', 'env-init', BASE_ENV, '.env.example', '--generate']);
  mustRun('node', [
    'infra/runner/runner.mjs',
    'env-init',
    SOURCES_ENV,
    'infra/pilot/pilot.env.example',
    '--generate',
  ]);
}

function requireEnv() {
  if (!existsSync(BASE_ENV) || !existsSync(SOURCES_ENV)) {
    fail('Stack pilot belum pernah dinaikkan: jalankan pnpm pilot:sources up.');
  }
}

function containerRunning(name) {
  const result = run('docker', ['inspect', '-f', '{{.State.Running}}', name]);
  return result.status === 0 && result.stdout.trim() === 'true';
}

/** Menjalankan skrip shell di container; sandi dibaca dari environment container. */
function execIn(container, script) {
  return run('docker', ['exec', container, 'sh', '-c', script]);
}

const mysqlRoot = (sql) => `MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N -B -e "${sql}"`;
const mysqlAs = (userVar, passwordVar, sql) =>
  `MYSQL_PWD="$${passwordVar}" mysql -h127.0.0.1 -u"$${userVar}" -N -B -e "${sql}"`;
const psqlRoot = (sql) => `psql -U postgres -d simpeg -At -c "${sql}"`;
const psqlAs = (sql) =>
  `PGPASSWORD="$SOURCE_SIMPEG_VIEW_PASSWORD" psql -h 127.0.0.1 -U "$SOURCE_SIMPEG_VIEW_USER" -d simpeg -At -c "${sql}"`;

async function up() {
  prepareEnv();
  // Image mock-source dibangun ulang agar mode vendor selalu sesuai kode terkini.
  console.log('Membangun image mock-source untuk vendor-mock...');
  compose(['build', 'vendor-mock'], { stdio: 'inherit' });
  console.log(
    'Menaikkan siakad-mock, simpeg-mock, dan vendor-mock (inisialisasi pertama ±1–3 menit)...',
  );
  compose(['up', '-d', '--wait', '--wait-timeout', '600', '--remove-orphans'], {
    stdio: 'inherit',
  });
  await status();
}

async function integrasi() {
  requireEnv();
  if (!containerRunning(SIAKAD)) fail(`${SIAKAD} tidak berjalan: jalankan pnpm pilot:sources up.`);
  mustRun('docker', ['exec', SIAKAD, 'bash', '/pilot/paket-integrasi.sh'], { stdio: 'inherit' });
  await status();
}

function down() {
  requireEnv();
  compose(['down', '-v', '--remove-orphans'], { stdio: 'inherit' });
  console.log(`✔ Stack ${PROJECT} dan volumenya dibongkar.`);
}

/** Satu pemeriksaan: kueri harus berhasil (allowed) atau ditolak hak akses (denied). */
function probe(label, container, script, expect) {
  const result = execIn(container, script);
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  const denied = /denied|permission/i.test(output);
  const ok = expect === 'allowed' ? result.status === 0 : result.status !== 0 && denied;
  const detail = expect === 'allowed' ? output.split('\n')[0] : denied ? 'ditolak' : output;
  console.log(`${ok ? '✔' : '✖'} ${label}: ${detail}`);
  return ok;
}

/** Nilai satu variabel dari sources.env; tidak pernah dicetak. */
function sourcesEnv(name) {
  const line = readFileSync(SOURCES_ENV, 'utf8')
    .split(/\r?\n/)
    .find((entry) => entry.startsWith(`${name}=`));
  return line === undefined ? '' : line.slice(name.length + 1);
}

/** Kunci API sah diterima (200) dan request tanpa kunci ditolak (401). */
async function vendorStatus() {
  if (!containerRunning(VENDOR)) {
    console.log('vendor-mock tidak berjalan');
    return false;
  }
  const call = (headers) =>
    fetch(VENDOR_URL, { headers, signal: AbortSignal.timeout(5_000) }).catch(() => undefined);
  const accepted = await call({ 'X-Api-Key': sourcesEnv('SOURCE_VENDOR_API_KEY') });
  const body = accepted?.ok ? await accepted.json() : undefined;
  console.log(`vendor-mock 127.0.0.1:18588  publikasi ${body?.total_data ?? '?'} rekaman`);
  const rejected = await call({});
  const okAccepted = accepted?.status === 200;
  const okRejected = rejected?.status === 401;
  console.log(
    `${okAccepted ? '✔' : '✖'}   kunci API sah: ${accepted?.status ?? 'tidak terjangkau'}`,
  );
  console.log(
    `${okRejected ? '✔' : '✖'}   tanpa kunci API: ${rejected?.status ?? 'tidak terjangkau'}`,
  );
  return okAccepted && okRejected;
}

async function status() {
  requireEnv();
  let ok = true;
  if (containerRunning(SIAKAD)) {
    const counts = execIn(
      SIAKAD,
      mysqlRoot(
        "SELECT COUNT(*), SUM(is_deleted), SUM(status_mhs = 'X'), SUM(tgl_lulus = '0000-00-00') FROM siakad.mhs",
      ),
    );
    if (counts.status !== 0) fail(`Gagal membaca siakad.mhs: ${counts.stderr.trim()}`);
    const [total, deleted, unknown, zeroDates] = counts.stdout.trim().split('\t');
    console.log(
      `siakad-mock 127.0.0.1:18586  mhs ${total} baris (terhapus ${deleted}, status X ${unknown}, tanggal 0000-00-00 ${zeroDates})`,
    );
    const view = execIn(
      SIAKAD,
      mysqlRoot(
        "SELECT COUNT(*) FROM information_schema.VIEWS WHERE TABLE_SCHEMA = 'apihub_integrasi' AND TABLE_NAME = 'v_mahasiswa'",
      ),
    );
    const hasView = view.status === 0 && view.stdout.trim() === '1';
    console.log(
      `  paket integrasi: ${hasView ? 'terpasang' : 'belum (kondisi S4; pnpm pilot:sources integrasi)'}`,
    );
    const table = ['SOURCE_SIAKAD_TABLE_USER', 'SOURCE_SIAKAD_TABLE_PASSWORD'];
    ok =
      probe(
        '  user tabel membaca siakad.mhs',
        SIAKAD,
        mysqlAs(...table, 'SELECT COUNT(*) FROM siakad.mhs'),
        'allowed',
      ) && ok;
    ok =
      probe(
        '  user tabel menulis siakad.mhs',
        SIAKAD,
        mysqlAs(...table, "UPDATE siakad.mhs SET nama = nama WHERE nim = ''"),
        'denied',
      ) && ok;
    ok =
      probe(
        '  user tabel membaca mysql.user',
        SIAKAD,
        mysqlAs(...table, 'SELECT COUNT(*) FROM mysql.user'),
        'denied',
      ) && ok;
    if (hasView) {
      const viewUser = ['SOURCE_SIAKAD_VIEW_USER', 'SOURCE_SIAKAD_VIEW_PASSWORD'];
      ok =
        probe(
          '  user view membaca v_mahasiswa',
          SIAKAD,
          mysqlAs(...viewUser, 'SELECT COUNT(*) FROM apihub_integrasi.v_mahasiswa'),
          'allowed',
        ) && ok;
      ok =
        probe(
          '  user view membaca tabel siakad.mhs',
          SIAKAD,
          mysqlAs(...viewUser, 'SELECT COUNT(*) FROM siakad.mhs'),
          'denied',
        ) && ok;
    }
  } else {
    console.log('siakad-mock tidak berjalan');
    ok = false;
  }

  if (containerRunning(SIMPEG)) {
    const counts = execIn(
      SIMPEG,
      psqlRoot(
        "SELECT count(*) FILTER (WHERE jenis_pegawai = 'dosen') || ' dosen, ' || count(*) FILTER (WHERE jenis_pegawai = 'tendik') || ' tendik' FROM kepegawaian.pegawai",
      ),
    );
    if (counts.status !== 0) fail(`Gagal membaca kepegawaian.pegawai: ${counts.stderr.trim()}`);
    console.log(`simpeg-mock 127.0.0.1:18587  pegawai ${counts.stdout.trim()}`);
    ok =
      probe(
        '  user view membaca apihub.v_dosen',
        SIMPEG,
        psqlAs('SELECT count(*) FROM apihub.v_dosen'),
        'allowed',
      ) && ok;
    ok =
      probe(
        '  user view membaca kepegawaian.pegawai',
        SIMPEG,
        psqlAs('SELECT count(*) FROM kepegawaian.pegawai'),
        'denied',
      ) && ok;
  } else {
    console.log('simpeg-mock tidak berjalan');
    ok = false;
  }
  ok = (await vendorStatus()) && ok;
  if (!ok) fail('Status sumber tiruan tidak sesuai harapan.');
}

const command = process.argv[2];
switch (command) {
  case 'up':
    await up();
    break;
  case 'integrasi':
    await integrasi();
    break;
  case 'status':
    await status();
    break;
  case 'down':
    down();
    break;
  default:
    fail('Perintah: up | integrasi | status | down');
}
