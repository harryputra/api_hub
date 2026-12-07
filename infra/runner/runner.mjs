#!/usr/bin/env node
// Alat bantu run.sh / run.bat POLMAN API HUB (SDD §10.3). Hanya modul bawaan Node.
//
//   env-init <target> <contoh> [--generate]  buat berkas env dari contoh bila belum ada; --generate
//                                            mengganti nilai rahasia contoh ("ganti-...") dengan acak
//   check-secrets <envfile>                  daftar rahasia/URL yang masih bernilai contoh (exit 3)
//   get <envfile> <KUNCI>                    cetak satu nilai berkas env
//   dev-start                                jalankan aplikasi di host (watch), env per aplikasi
//   dev-migrate [--demo]                     migrasi + seed esensial (+ seed demo) ke PostgreSQL dev
//   dev-env <aplikasi>                       cetak env satu aplikasi mode dev (KUNCI=NILAI)
//   e2e-env --mode dev|ci [--github]         variabel E2E_* untuk suite E2E (pnpm test:e2e)
import { spawn, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const isWindows = process.platform === 'win32';

// Pola nilai contoh di .env*.example. Selaras dengan PLACEHOLDER_PATTERN seed esensial.
const PLACEHOLDER = /ganti|change[-_ ]?me|contoh|placeholder/i;
const SECRET_KEY = /(PASSWORD|SECRET|_KEY$|_KEY_)/;
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

// Port host mode dev (SDD §10.3). Port metrik 1908x dibaca Prometheus profil obs dev.
const DEV = {
  publicUrl: 'http://localhost:18080',
  postgres: '127.0.0.1:15432',
  redisUrl: 'redis://127.0.0.1:16379',
  keycloakUrl: 'http://127.0.0.1:18081',
  mockSourceUrl: 'http://127.0.0.1:18085',
};

const E2E_TARGETS = {
  dev: {
    envFile: '.env',
    gateway: 'http://localhost:18080',
    dataService: 'http://127.0.0.1:18084',
    management: 'http://127.0.0.1:18083',
    redis: 'redis://127.0.0.1:16379',
    toxiproxy: '',
  },
  ci: {
    envFile: '.env.ci',
    gateway: 'http://localhost:18380',
    dataService: 'http://127.0.0.1:18384',
    management: 'http://127.0.0.1:18383',
    redis: 'redis://127.0.0.1:16380',
    toxiproxy: 'http://127.0.0.1:18386',
  },
};

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function parseEnv(text) {
  const values = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    values.set(key, value);
  }
  return values;
}

function readEnvFile(path) {
  if (!existsSync(path))
    fail(`${path} belum ada. Jalankan ./run.sh (atau run.bat) agar dibuat dari contoh.`);
  return parseEnv(readFileSync(path, 'utf8'));
}

function requireValue(env, key, file) {
  const value = env.get(key);
  if (!value) fail(`${key} kosong di ${file}.`);
  return value;
}

function randomSecret(length = 40) {
  let out = '';
  for (let i = 0; i < length; i += 1) out += ALNUM[randomInt(ALNUM.length)];
  return out;
}

function envInit([target, example, ...flags]) {
  if (!target || !example) fail('Pemakaian: env-init <target> <contoh> [--generate]');
  if (existsSync(target)) {
    console.log(`${target} sudah ada; tidak diubah.`);
    return;
  }
  if (!existsSync(example)) fail(`${example} tidak ditemukan.`);
  const generate = flags.includes('--generate');
  let generated = 0;
  const lines = readFileSync(example, 'utf8')
    .split(/\r?\n/)
    .map((line) => {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
      if (!generate || !match) return line;
      const [, key, value] = match;
      if (!SECRET_KEY.test(key) || !PLACEHOLDER.test(value)) return line;
      generated += 1;
      return `${key}=${randomSecret()}`;
    });
  writeFileSync(target, lines.join('\n').replace(/\n*$/, '\n'), { encoding: 'utf8', mode: 0o600 });
  console.log(
    generate
      ? `${target} dibuat dari ${example}; ${generated} rahasia diisi nilai acak.`
      : `${target} dibuat dari ${example}. Ganti semua nilai "ganti-..." sebelum dipakai.`,
  );
}

function checkSecrets([file]) {
  if (!file) fail('Pemakaian: check-secrets <envfile>');
  const env = readEnvFile(file);
  const findings = [];
  for (const [key, value] of env) {
    // E2E_* dan DEMO_* hanya dipakai realm non-produksi; realm produksi tidak memuatnya.
    if (/^(E2E_|DEMO_)/.test(key)) continue;
    if (SECRET_KEY.test(key) && PLACEHOLDER.test(value))
      findings.push(`${key} masih bernilai contoh`);
  }
  const publicUrl = env.get('APIHUB_PUBLIC_URL') ?? '';
  if (/\.invalid|contoh|example/i.test(publicUrl))
    findings.push('APIHUB_PUBLIC_URL masih URL contoh');
  if (/@(example\.(com|org|net)|[^@]*\.invalid)$/i.test(env.get('ADMIN_EMAIL') ?? '')) {
    findings.push('ADMIN_EMAIL masih alamat contoh');
  }
  for (const finding of findings) console.log(`⚠ ${finding}`);
  if (findings.length > 0) process.exit(3);
  console.log('✔ Tidak ada rahasia bernilai contoh.');
}

function getValue([file, key]) {
  if (!file || !key) fail('Pemakaian: get <envfile> <KUNCI>');
  process.stdout.write(`${readEnvFile(file).get(key) ?? ''}\n`);
}

function postgresUrl(user, password, database = 'apihub') {
  return `postgresql://${user}:${encodeURIComponent(password)}@${DEV.postgres}/${database}`;
}

// Bawaan aplikasi 0.0.0.0 cocok untuk container; di host dev metrik cukup di loopback. Docker
// Desktop meneruskan host.docker.internal ke loopback host sehingga Prometheus dev tetap bisa
// scrape; Linux Docker Engine tidak (target aplikasi tampil down di profil obs).
const METRICS_HOST_DEV = '127.0.0.1';

function devAppEnv(app, env) {
  const file = '.env';
  const need = (key) => requireValue(env, key, file);
  const logLevel = env.get('LOG_LEVEL') || 'info';
  const problemBase = need('PROBLEM_TYPE_BASE_URL');
  const policyDefaults = {
    POLICY_DEFAULT_PER_MINUTE: env.get('POLICY_DEFAULT_PER_MINUTE') || '120',
    POLICY_DEFAULT_PER_DAY: env.get('POLICY_DEFAULT_PER_DAY') || '50000',
  };
  switch (app) {
    case 'data-service':
      // HOST 0.0.0.0: APISIX di container menjangkau Data Service lewat host.docker.internal:18084
      // (di Linux Docker Engine host-gateway bukan loopback). Metrik tetap hanya di loopback.
      return {
        PORT: '18084',
        HOST: '0.0.0.0',
        METRICS_PORT: '19084',
        METRICS_HOST: METRICS_HOST_DEV,
        LOG_LEVEL: logLevel,
        SERVICE_ENVIRONMENT: 'production',
        REDIS_URL: DEV.redisUrl,
        REDIS_USERNAME: 'ds',
        REDIS_PASSWORD: need('REDIS_DS_PASSWORD'),
        TOKEN_ISSUER: `${DEV.publicUrl}/realms/apihub-clients`,
        TOKEN_AUDIENCE: 'api-hub-data',
        JWKS_URL: `${DEV.keycloakUrl}/realms/apihub-clients/protocol/openid-connect/certs`,
        PUBLICATION_SOURCE_URL: DEV.mockSourceUrl,
        PSEUDONYM_KEY_PUBLICATION: need('PSEUDONYM_KEY_PUBLICATION'),
        PSEUDONYM_KEY_EMPLOYEE: need('PSEUDONYM_KEY_EMPLOYEE'),
        CURSOR_HMAC_KEY: need('CURSOR_HMAC_KEY'),
        CURSOR_HMAC_KEY_PREVIOUS: env.get('CURSOR_HMAC_KEY_PREVIOUS') ?? '',
        PROBLEM_TYPE_BASE_URL: problemBase,
      };
    case 'management-api':
      return {
        PORT: '18083',
        HOST: '127.0.0.1',
        METRICS_PORT: '19083',
        METRICS_HOST: METRICS_HOST_DEV,
        LOG_LEVEL: logLevel,
        DATABASE_URL: postgresUrl('apihub_mgmt', need('APIHUB_MGMT_PASSWORD')),
        REDIS_URL: DEV.redisUrl,
        REDIS_USERNAME: 'cp',
        REDIS_PASSWORD: need('REDIS_CP_PASSWORD'),
        TOKEN_ISSUER: `${DEV.publicUrl}/realms/apihub-portal`,
        TOKEN_AUDIENCE: 'api-hub-management',
        JWKS_URL: `${DEV.keycloakUrl}/realms/apihub-portal/protocol/openid-connect/certs`,
        PROBLEM_TYPE_BASE_URL: problemBase,
        ...policyDefaults,
      };
    case 'worker':
      return {
        PORT: '18086',
        HOST: '127.0.0.1',
        METRICS_PORT: '19086',
        METRICS_HOST: METRICS_HOST_DEV,
        LOG_LEVEL: logLevel,
        DATABASE_URL: postgresUrl('apihub_worker', need('APIHUB_WORKER_PASSWORD')),
        REDIS_URL: DEV.redisUrl,
        REDIS_USERNAME: 'cp',
        REDIS_PASSWORD: need('REDIS_CP_PASSWORD'),
        ...policyDefaults,
      };
    case 'mock-source':
      return {
        PORT: '18085',
        HOST: '127.0.0.1',
        LOG_LEVEL: logLevel,
        MOCK_SEED: env.get('MOCK_SEED') || '20261207',
      };
    default:
      return fail(
        `Aplikasi tidak dikenal: ${app}. Pilih data-service, management-api, worker, mock-source.`,
      );
  }
}

const DEV_APPS = ['mock-source', 'data-service', 'management-api', 'worker'];

function pnpm(args, options = {}) {
  // Node menolak menjalankan .cmd tanpa shell di Windows; argumen di sini tanpa spasi.
  return {
    command: 'corepack',
    args: ['pnpm', ...args],
    options: { shell: isWindows, ...options },
  };
}

function runPnpm(args, env = process.env) {
  const { command, args: full, options } = pnpm(args, { stdio: 'inherit', env });
  const result = spawnSync(command, full, options);
  if (result.error) fail(`Gagal menjalankan corepack pnpm: ${result.error.message}`);
  if (result.status !== 0) fail(`Perintah "pnpm ${args.join(' ')}" gagal (kode ${result.status}).`);
}

function devEnv([app]) {
  if (!app) fail('Pemakaian: dev-env <aplikasi>');
  const values = devAppEnv(app, readEnvFile('.env'));
  for (const [key, value] of Object.entries(values)) console.log(`${key}=${value}`);
}

function devMigrate(flags) {
  const env = readEnvFile('.env');
  const ownerPassword = requireValue(env, 'APIHUB_OWNER_PASSWORD', '.env');
  const childEnv = {
    ...process.env,
    DATABASE_URL: postgresUrl('apihub_owner', ownerPassword),
    // Basis data shadow hanya ada di dev (APIHUB_CREATE_SHADOW_DB) untuk prisma migrate dev.
    SHADOW_DATABASE_URL: postgresUrl('apihub_owner', ownerPassword, 'apihub_shadow'),
    ADMIN_EMAIL: requireValue(env, 'ADMIN_EMAIL', '.env'),
    ADMIN_PASSWORD: env.get('ADMIN_PASSWORD') ?? '',
  };
  runPnpm(['--filter', '@apihub/db...', 'run', 'build'], childEnv);
  runPnpm(['--filter', '@apihub/db', 'run', 'migrate:deploy'], childEnv);
  runPnpm(['--filter', '@apihub/db', 'run', 'seed:essential'], childEnv);
  if (flags.includes('--demo')) runPnpm(['--filter', '@apihub/db', 'run', 'seed:demo'], childEnv);
}

function stopChild(child) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (isWindows) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
}

function devStart() {
  const env = readEnvFile('.env');
  const appEnvs = Object.fromEntries(DEV_APPS.map((app) => [app, devAppEnv(app, env)]));
  runPnpm(['run', 'build:packages']);

  const colors = ['36', '35', '33', '32'];
  const useColor = process.stdout.isTTY === true;
  const children = DEV_APPS.map((app, index) => {
    const label = useColor ? `\x1b[${colors[index]}m[${app}]\x1b[0m` : `[${app}]`;
    const { command, args, options } = pnpm(['--filter', `@apihub/${app}`, 'run', 'start:dev'], {
      env: { ...process.env, ...appEnvs[app] },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !isWindows,
    });
    const child = spawn(command, args, options);
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on('line', (line) => console.log(`${label} ${line}`));
    }
    child.on('exit', (code, signal) => {
      console.log(`${label} berhenti (${signal ?? `kode ${code}`}).`);
    });
    return child;
  });

  let stopping = false;
  const stopAll = () => {
    if (stopping) return;
    stopping = true;
    console.log('Menghentikan aplikasi dev...');
    for (const child of children) stopChild(child);
  };
  process.on('SIGINT', stopAll);
  process.on('SIGTERM', stopAll);

  let remaining = children.length;
  for (const child of children) {
    child.on('exit', () => {
      remaining -= 1;
      if (remaining === 0) process.exit(stopping ? 0 : 1);
    });
  }
}

function e2eEnv(flags) {
  const modeIndex = flags.indexOf('--mode');
  const mode = modeIndex >= 0 ? flags[modeIndex + 1] : undefined;
  const target = mode ? E2E_TARGETS[mode] : undefined;
  if (!target) fail('Pemakaian: e2e-env --mode dev|ci [--github]');
  const env = readEnvFile(target.envFile);
  const need = (key) => requireValue(env, key, target.envFile);
  const values = {
    E2E_GATEWAY_URL: target.gateway,
    E2E_TOKEN_URL: `${target.gateway}/realms/apihub-clients/protocol/openid-connect/token`,
    E2E_PORTAL_TOKEN_URL: `${target.gateway}/realms/apihub-portal/protocol/openid-connect/token`,
    E2E_DATA_SERVICE_URL: target.dataService,
    E2E_MANAGEMENT_URL: target.management,
    E2E_CONSUMER_SECRET: need('E2E_CONSUMER_SECRET'),
    E2E_ADMIN_SECRET: need('E2E_ADMIN_SECRET'),
    E2E_REDIS_URL: target.redis,
    E2E_REDIS_USERNAME: 'cp',
    E2E_REDIS_PASSWORD: need('REDIS_CP_PASSWORD'),
    E2E_TOXIPROXY_URL: target.toxiproxy,
  };
  if (flags.includes('--github')) {
    const githubEnv = process.env.GITHUB_ENV;
    if (!githubEnv) fail('--github hanya untuk GitHub Actions (GITHUB_ENV tidak ada).');
    for (const [key, value] of Object.entries(values)) {
      if (SECRET_KEY.test(key) && value) console.log(`::add-mask::${value}`);
    }
    appendFileSync(
      githubEnv,
      Object.entries(values)
        .map(([k, v]) => `${k}=${v}\n`)
        .join(''),
    );
    console.log(`Variabel E2E (${mode}) ditulis ke GITHUB_ENV.`);
    return;
  }
  for (const [key, value] of Object.entries(values)) console.log(`${key}=${value}`);
}

const [command, ...rest] = process.argv.slice(2);
switch (command) {
  case 'env-init':
    envInit(rest);
    break;
  case 'check-secrets':
    checkSecrets(rest);
    break;
  case 'get':
    getValue(rest);
    break;
  case 'dev-start':
    devStart();
    break;
  case 'dev-migrate':
    devMigrate(rest);
    break;
  case 'dev-env':
    devEnv(rest);
    break;
  case 'e2e-env':
    e2eEnv(rest);
    break;
  default:
    fail('Perintah: env-init | check-secrets | get | dev-start | dev-migrate | dev-env | e2e-env');
}
