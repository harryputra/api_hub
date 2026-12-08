#!/usr/bin/env node
// Harness PoC ADR-001 (APISIX standalone sebagai gateway tipis, docs/adr/ADR-001-api-gateway.md).
// Menjalankan kriteria PoC-1 s.d. PoC-8 terhadap stack Compose terisolasi apihub-poc: Keycloak
// realm non-produksi, APISIX dengan berkas rute hasil scripts/gen-apisix.mjs, dan upstream tiruan
// berlatensi tetap (infra/poc/gateway/upstream.mjs) di tempat Data Service, sehingga yang diukur
// hanya gateway. Beban dibangkitkan k6 (infra/poc/gateway/load.js) di container pada jaringan
// stack. Hanya modul bawaan Node; butuh Docker Compose v2 dan packages/contracts/dist
// (corepack pnpm build:packages) untuk PoC-6.
//
// Pemakaian (dari root repositori):
//   node scripts/poc-gateway.mjs               semua PoC dengan durasi ADR (±55 menit)
//   node scripts/poc-gateway.mjs --quick       durasi dipersingkat untuk uji asap harness (±10 menit)
//   node scripts/poc-gateway.mjs --only 2,3,8  hanya PoC tertentu
//   node scripts/poc-gateway.mjs --keep        stack tidak dibongkar setelah selesai
// Hasil: .poc/gateway/results/<waktu>/report.json dan report.md. Keluar 1 bila ada PoC gagal.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import os from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const WORK = join(root, '.poc', 'gateway');
const ENV_FILE = join(WORK, '.env.poc');
const APISIX_COPY = join(WORK, 'apisix.yaml');
const REPO_APISIX = join(root, 'infra', 'apisix', 'apisix.yaml');
const K6_SCRIPTS = join(root, 'infra', 'poc', 'gateway');
const CONTRACTS_DIST = join(root, 'packages', 'contracts', 'dist', 'index.js');

const K6_IMAGE = 'grafana/k6:2.4.0';
const APISIX_IMAGE = 'apache/apisix:3.21.0-debian';
const KEYCLOAK_IMAGE = 'apihub/keycloak:26.8.2';
const PROJECT = 'apihub-poc';
const NETWORK = `${PROJECT}_app`;
const HOST = '127.0.0.1';
const PORTS = {
  gateway: 18480,
  keycloak: 18481,
  apisixMetrics: 18482,
  upstream: 18485,
  kcMgmt: 18487,
};
const GATEWAY = `http://${HOST}:${PORTS.gateway}`;
const KEYCLOAK = `http://${HOST}:${PORTS.keycloak}`;
const PUBLIC_URL = `http://localhost:${PORTS.gateway}`;
const INTERNAL_TARGET = 'http://apisix:9080/api/v1/publications';
const INTERNAL_TOKEN_URL =
  'http://keycloak:8080/realms/apihub-clients/protocol/openid-connect/token';
const DATA_PATH = '/api/v1/publications';
const DATA_ROUTES = new Set(['data-listPublications', 'listPublications']);
const REALM = 'apihub-clients';
const PORTAL_REALM = 'apihub-portal';
const CLIENT = {
  consumer: 'e2e-consumer-production',
  longLived: 'e2e-longlived-production',
  noScope: 'e2e-noscope-production',
  noAudience: 'e2e-noaudience-production',
  portalAdmin: 'apihub-e2e',
  otherScope: 'poc-otherscope-production',
};
const OTHER_SCOPE = 'poc.other.read';
const DATA_SCOPE = 'publication.records.read';
const LATENCY_LIMIT_MS = 20;
const RELOAD_LIMIT_S = 5;

const DURATIONS = {
  full: {
    rotation: { warmS: 60, retireAfterS: 600, tailS: 120, refreshS: 30 },
    outage: { warmS: 60, outageS: 600, tailS: 60, refreshS: 30 },
    overhead: { warmS: 30, durationS: 900, rate: 250 },
    reload: { durationS: 90, applyAtS: 20, revertAtS: 50 },
  },
  quick: {
    rotation: { warmS: 20, retireAfterS: 60, tailS: 30, refreshS: 10 },
    outage: { warmS: 20, outageS: 60, tailS: 20, refreshS: 10 },
    overhead: { warmS: 10, durationS: 60, rate: 250 },
    reload: { durationS: 60, applyAtS: 15, revertAtS: 35 },
  },
};

const ORDER = ['PoC-6', 'PoC-2', 'PoC-3', 'PoC-5', 'PoC-1', 'PoC-4', 'PoC-7', 'PoC-8'];
const TITLES = {
  'PoC-1': 'Rotasi kunci penanda tangan tanpa putus',
  'PoC-2': 'Validasi audience',
  'PoC-3': 'Scope per rute',
  'PoC-4': 'Overhead gateway',
  'PoC-5': 'Muat ulang konfigurasi',
  'PoC-6': 'Deteksi drift',
  'PoC-7': 'Keycloak tidak tersedia',
  'PoC-8': 'Format galat penolakan',
};
const CRITERIA = {
  'PoC-1': 'Tidak ada respons 401 karena kunci tak dikenal (RS-05)',
  'PoC-2': 'Token tanpa aud api-hub-data dan token realm apihub-portal ditolak di gateway',
  'PoC-3': 'Token sah dengan scope endpoint lain ditolak di gateway',
  'PoC-4': `p95 apisix_http_latency{type="apisix"} ≤${LATENCY_LIMIT_MS} ms pada 250 RPS (LT-02)`,
  'PoC-5': `Tanpa galat; perubahan berlaku ≤${RELOAD_LIMIT_S} detik`,
  'PoC-6': 'Pemeriksaan CI gagal bila berkas diubah manual',
  'PoC-7': 'Token yang belum kedaluwarsa tetap diterima',
  'PoC-8': '401, 403, 429 dari gateway berupa application/problem+json dengan code dan request_id',
};

// ------------------------------------------------------------------------ argumen
const argv = process.argv.slice(2);
const KNOWN = new Set(['--quick', '--keep', '--only']);
for (const [index, arg] of argv.entries()) {
  if (arg.startsWith('--') && !KNOWN.has(arg)) fail(`Argumen tidak dikenal: ${arg}`);
  if (!arg.startsWith('--') && argv[index - 1] !== '--only') fail(`Argumen tidak dikenal: ${arg}`);
}
const mode = argv.includes('--quick') ? 'quick' : 'full';
const keep = argv.includes('--keep');
const onlyArg = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : undefined;
if (argv.includes('--only') && !onlyArg) fail('--only butuh daftar, misalnya --only 2,3,8');
const selected = onlyArg
  ? ORDER.filter((id) =>
      onlyArg
        .split(',')
        .map((value) => `PoC-${value.trim().replace(/^poc-/i, '')}`)
        .includes(id),
    )
  : ORDER;
if (selected.length === 0) fail(`--only tidak cocok dengan PoC mana pun (${ORDER.join(', ')}).`);
const durations = DURATIONS[mode];

// ------------------------------------------------------------------------ utilitas
function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
const round = (value, digits = 1) =>
  value === null || value === undefined ? null : Number(value.toFixed(digits));

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw new Error(`${command} gagal dijalankan: ${result.error.message}`);
  return result;
}

function mustRun(command, args, options) {
  const result = run(command, args, options);
  if (result.status !== 0) {
    const output = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim().slice(-1200);
    throw new Error(
      `${command} ${args.slice(0, 6).join(' ')} gagal (kode ${result.status}):\n${output}`,
    );
  }
  return result;
}

function parseEnv(text) {
  const values = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    values[line.slice(0, eq).trim()] = value;
  }
  return values;
}

const composeEnv = {
  ...process.env,
  APIHUB_MODE: 'poc',
  COMPOSE_PROJECT_NAME: PROJECT,
  COMPOSE_PROFILES: 'data,keycloak,gateway,poc',
  APIHUB_PUBLIC_URL: PUBLIC_URL,
  KEYCLOAK_REALM_VARIANT: 'nonprod',
  SEED_DEMO: 'false',
};

function compose(args, options = {}) {
  return mustRun(
    'docker',
    [
      'compose',
      '-f',
      'infra/compose/compose.yaml',
      '-f',
      'infra/compose/compose.poc.yaml',
      '--env-file',
      ENV_FILE,
      ...args,
    ],
    { env: composeEnv, ...options },
  );
}

async function http(url, { timeoutMs = 20_000, ...init } = {}) {
  const started = performance.now();
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let body = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  return {
    status: response.status,
    headers: response.headers,
    text,
    body,
    ms: performance.now() - started,
  };
}

const form = (values) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(values),
});

function decodeJwt(token) {
  const [header, payload] = token.split('.');
  const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  return { header: decode(header), payload: decode(payload) };
}

function portOpen(port) {
  return new Promise((resolve) => {
    const socket = connect({ host: HOST, port });
    socket.setTimeout(500);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}

// ------------------------------------------------------------------------ stack
let env = {};
let resultsDir = '';
let activeK6 = null;
let pendingK6 = Promise.resolve();
let restoreRepoApisix = null;

function prepareWorkspace() {
  mkdirSync(WORK, { recursive: true });
  if (!existsSync(ENV_FILE)) {
    mustRun('node', [
      'infra/runner/runner.mjs',
      'env-init',
      ENV_FILE,
      '.env.example',
      '--generate',
    ]);
  }
  env = parseEnv(readFileSync(ENV_FILE, 'utf8'));
  for (const key of ['E2E_CONSUMER_SECRET', 'E2E_ADMIN_SECRET', 'KEYCLOAK_ADMIN_PASSWORD']) {
    if (!env[key] || /ganti/i.test(env[key]))
      fail(`${key} kosong atau bernilai contoh di ${ENV_FILE}.`);
  }
  // Salinan segar setiap run: PoC-5 mengubah salinan ini, bukan berkas repositori.
  writeFileSync(APISIX_COPY, readFileSync(REPO_APISIX, 'utf8'));
  resultsDir = join(WORK, 'results', new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(resultsDir, { recursive: true });
}

async function checkPorts() {
  for (const port of Object.values(PORTS)) {
    if (!(await portOpen(port))) continue;
    const ours = run('docker', [
      'ps',
      '-q',
      '--filter',
      `label=com.docker.compose.project=${PROJECT}`,
      '--filter',
      `publish=${port}`,
    ]).stdout.trim();
    if (!ours) fail(`Port ${port} dipakai proses lain; bebaskan dulu (PoC memakai 1848x).`);
  }
}

async function waitFor(description, probe, timeoutMs, intervalMs = 500) {
  const started = Date.now();
  let last = 'belum dicoba';
  while (Date.now() - started < timeoutMs) {
    try {
      const outcome = await probe();
      if (outcome === true) return Date.now() - started;
      last = String(outcome);
    } catch (error) {
      last = error.message;
    }
    await sleep(intervalMs);
  }
  throw new Error(
    `${description} tidak tercapai dalam ${timeoutMs / 1000} detik (terakhir: ${last}).`,
  );
}

async function stackUp() {
  log('Menaikkan stack apihub-poc (postgres, keycloak, apisix, upstream tiruan)...');
  compose(['up', '-d', '--wait', '--wait-timeout', '420', '--remove-orphans'], {
    stdio: 'inherit',
  });
  try {
    await waitFor(
      'Gateway → upstream tiruan',
      async () => (await http(`${GATEWAY}/api/health`)).status === 200 || 'belum 200',
      60_000,
    );
    await waitFor(
      'Token client konsumen',
      async () => typeof (await clientToken(REALM, CLIENT.consumer)) === 'string',
      120_000,
    );
    // Request sah pertama mengisi cache discovery dan JWKS gateway (shared dict semua worker).
    await waitFor(
      'Gateway menerima token sah',
      async () =>
        (await gateway(DATA_PATH, { token: await clientToken(REALM, CLIENT.consumer) })).status ===
          200 || 'belum 200',
      60_000,
    );
  } catch (error) {
    // Log disimpan sebelum stack dibongkar: container healthy belum tentu melayani (temuan T-6).
    for (const service of ['keycloak', 'apisix']) {
      const logs = run('docker', ['logs', '--tail', '300', `${PROJECT}-${service}`]);
      writeFileSync(join(resultsDir, `stack-${service}.log`), `${logs.stdout}${logs.stderr}`);
    }
    throw error;
  }
  log('Stack siap.');
}

function stackDown() {
  if (activeK6) run('docker', ['rm', '-f', activeK6]);
  if (keep) {
    log(`Stack dibiarkan berjalan (--keep). Bongkar: docker compose -p ${PROJECT} down -v`);
    return;
  }
  log('Membongkar stack apihub-poc beserta volumenya...');
  compose(['down', '-v', '--remove-orphans'], { stdio: 'inherit' });
}

async function waitHealthy(container, timeoutMs) {
  await waitFor(
    `${container} sehat`,
    async () => {
      const status = run('docker', [
        'inspect',
        '-f',
        '{{.State.Health.Status}}',
        container,
      ]).stdout.trim();
      return status === 'healthy' || status;
    },
    timeoutMs,
  );
}

// ------------------------------------------------------------------------ Keycloak
async function clientToken(realm, clientId, secret = env.E2E_CONSUMER_SECRET) {
  const result = await http(
    `${KEYCLOAK}/realms/${realm}/protocol/openid-connect/token`,
    form({ grant_type: 'client_credentials', client_id: clientId, client_secret: secret }),
  );
  const token = result.body?.access_token;
  if (result.status !== 200 || typeof token !== 'string') {
    throw new Error(`Token ${clientId} (${realm}) gagal diterbitkan: HTTP ${result.status}.`);
  }
  return token;
}

async function admin(method, path, body) {
  const login = await http(
    `${KEYCLOAK}/realms/master/protocol/openid-connect/token`,
    form({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: env.KEYCLOAK_ADMIN_USERNAME,
      password: env.KEYCLOAK_ADMIN_PASSWORD,
    }),
  );
  if (login.status !== 200) throw new Error(`Login admin Keycloak gagal: HTTP ${login.status}.`);
  const result = await http(`${KEYCLOAK}/admin/realms/${REALM}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${login.body.access_token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (result.status >= 300) {
    throw new Error(`Admin ${method} ${path}: HTTP ${result.status} ${result.text.slice(0, 300)}`);
  }
  return result;
}

const createdId = (result) => result.headers.get('location')?.split('/').pop();

async function jwksKids() {
  const result = await http(`${KEYCLOAK}/realms/${REALM}/protocol/openid-connect/certs`);
  return (result.body?.keys ?? []).map((key) => key.kid);
}

/** Jumlah request ke endpoint JWKS Keycloak (metrik Micrometer port manajemen). */
async function keycloakJwksRequests() {
  const result = await http(`http://${HOST}:${PORTS.kcMgmt}/metrics`);
  let total = 0;
  for (const line of result.text.split('\n')) {
    if (!line.startsWith('http_server_requests_seconds_count{')) continue;
    if (!/uri="[^"]*\/certs"/.test(line)) continue;
    total += Number(line.slice(line.lastIndexOf(' ') + 1));
  }
  return total;
}

/** Client scope dan client "scope endpoint lain" untuk PoC-3, dibuat lewat Admin REST API. */
async function ensureOtherScopeClient() {
  const scopes = (await admin('GET', '/client-scopes')).body;
  let scopeId = scopes.find((scope) => scope.name === OTHER_SCOPE)?.id;
  if (!scopeId) {
    scopeId = createdId(
      await admin('POST', '/client-scopes', {
        name: OTHER_SCOPE,
        protocol: 'openid-connect',
        attributes: { 'include.in.token.scope': 'true', 'display.on.consent.screen': 'false' },
      }),
    );
  }
  const audienceId = scopes.find((scope) => scope.name === 'api-hub-data-audience')?.id;
  if (!audienceId) throw new Error('Client scope api-hub-data-audience tidak ada di realm.');

  const existing = (await admin('GET', `/clients?clientId=${CLIENT.otherScope}`)).body;
  let clientId = existing[0]?.id;
  if (!clientId) {
    clientId = createdId(
      await admin('POST', '/clients', {
        clientId: CLIENT.otherScope,
        protocol: 'openid-connect',
        publicClient: false,
        serviceAccountsEnabled: true,
        standardFlowEnabled: false,
        directAccessGrantsEnabled: false,
        clientAuthenticatorType: 'client-secret',
        secret: env.E2E_CONSUMER_SECRET,
        attributes: { 'client_credentials.use_refresh_token': 'false' },
      }),
    );
  }
  for (const id of [audienceId, scopeId]) {
    await admin('PUT', `/clients/${clientId}/default-client-scopes/${id}`);
  }
  const token = await clientToken(REALM, CLIENT.otherScope);
  const { payload } = decodeJwt(token);
  const scopesInToken = String(payload.scope ?? '').split(' ');
  const audience = [payload.aud].flat();
  if (!scopesInToken.includes(OTHER_SCOPE) || scopesInToken.includes(DATA_SCOPE)) {
    throw new Error(`Token ${CLIENT.otherScope} memuat scope tak terduga: ${payload.scope}`);
  }
  if (!audience.includes('api-hub-data')) {
    throw new Error(`Token ${CLIENT.otherScope} tanpa aud api-hub-data: ${audience.join(',')}`);
  }
  return { token, scope: payload.scope, aud: audience };
}

// ------------------------------------------------------------------------ gateway dan metrik
function gateway(path, { token, headers = {}, timeoutMs } = {}) {
  return http(`${GATEWAY}${path}`, {
    timeoutMs,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
  });
}

async function upstreamTotal() {
  return (await http(`http://${HOST}:${PORTS.upstream}/__poc/stats`)).body.total;
}

/** Request ke gateway sambil menghitung berapa yang sampai ke upstream tiruan. */
async function throughGateway(path, options) {
  const before = await upstreamTotal();
  const result = await gateway(path, options);
  return { result, reachedUpstream: (await upstreamTotal()) - before };
}

function problemCheck(result, expectedStatus, expectedCode) {
  const contentType = result.headers.get('content-type') ?? '';
  const headerId = result.headers.get('x-request-id');
  const body = result.body ?? {};
  const checks = {
    status: result.status === expectedStatus,
    content_type: contentType.startsWith('application/problem+json'),
    code: expectedCode === undefined ? typeof body.code === 'string' : body.code === expectedCode,
    body_status: body.status === result.status,
    request_id:
      typeof body.request_id === 'string' &&
      body.request_id.length > 0 &&
      body.request_id === headerId,
    type: typeof body.type === 'string' && body.type.startsWith(env.PROBLEM_TYPE_BASE_URL ?? ''),
  };
  return {
    ok: Object.values(checks).every(Boolean),
    status: result.status,
    code: body.code ?? null,
    content_type: contentType,
    request_id: body.request_id ?? null,
    x_request_id: headerId,
    failed_checks: Object.entries(checks)
      .filter(([, passed]) => !passed)
      .map(([name]) => name),
    body: result.body === null ? result.text.slice(0, 200) : undefined,
  };
}

function parseLabels(text) {
  const labels = {};
  for (const match of text.matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g)) labels[match[1]] = match[2];
  return labels;
}

/** Bucket kumulatif apisix_http_latency per tipe untuk rute data. */
async function apisixLatencyBuckets() {
  const result = await http(`http://${HOST}:${PORTS.apisixMetrics}/apisix/prometheus/metrics`);
  const buckets = { apisix: new Map(), upstream: new Map(), request: new Map() };
  for (const line of result.text.split('\n')) {
    if (!line.startsWith('apisix_http_latency_bucket{')) continue;
    const labels = parseLabels(line.slice(line.indexOf('{') + 1, line.lastIndexOf('}')));
    const target = buckets[labels.type];
    if (!target || !DATA_ROUTES.has(labels.route)) continue;
    const le = labels.le === '+Inf' ? Infinity : Number(labels.le);
    target.set(le, (target.get(le) ?? 0) + Number(line.slice(line.lastIndexOf(' ') + 1)));
  }
  return buckets;
}

/** Kuantil gaya histogram_quantile Prometheus (interpolasi linear di dalam bucket). */
function histogramQuantile(q, cumulative) {
  const total = cumulative.at(-1)?.count ?? 0;
  if (total === 0) return null;
  const rank = q * total;
  let previousLe = 0;
  let previousCount = 0;
  for (const { le, count } of cumulative) {
    if (count >= rank) {
      if (le === Infinity) return previousLe;
      const inBucket = count - previousCount;
      return (
        previousLe + (le - previousLe) * (inBucket === 0 ? 1 : (rank - previousCount) / inBucket)
      );
    }
    previousLe = le;
    previousCount = count;
  }
  return previousLe;
}

function latencySummary(before, after) {
  const summary = {};
  for (const type of Object.keys(after)) {
    const cumulative = [...after[type].entries()]
      .map(([le, count]) => ({ le, count: count - (before[type].get(le) ?? 0) }))
      .sort((a, b) => a.le - b.le);
    const total = cumulative.at(-1)?.count ?? 0;
    const withinLimit = cumulative.find((bucket) => bucket.le === LATENCY_LIMIT_MS)?.count ?? null;
    summary[type] = {
      count: total,
      p50_ms: round(histogramQuantile(0.5, cumulative), 2),
      p95_ms: round(histogramQuantile(0.95, cumulative), 2),
      p99_ms: round(histogramQuantile(0.99, cumulative), 2),
      share_le_20ms: total > 0 && withinLimit !== null ? round(withinLimit / total, 4) : null,
      buckets: Object.fromEntries(
        cumulative.map(({ le, count }) => [le === Infinity ? '+Inf' : String(le), count]),
      ),
    };
  }
  return summary;
}

function apisixErrorLines(sinceIso) {
  const result = run('docker', ['logs', '--since', sinceIso, `${PROJECT}-apisix`]);
  return `${result.stdout}\n${result.stderr}`
    .split('\n')
    .filter((line) => /\[(error|crit|alert|emerg)\]/.test(line));
}

function containerStats(container) {
  return run('docker', [
    'stats',
    '--no-stream',
    '--format',
    '{{.CPUPerc}} CPU, {{.MemUsage}}',
    container,
  ]).stdout.trim();
}

// ------------------------------------------------------------------------ k6
function startK6(name, params) {
  const summaryFile = join(resultsDir, `${name}.json`);
  const logFile = join(resultsDir, `${name}.k6.log`);
  const container = `${PROJECT}-k6-${name}`;
  const userArgs =
    typeof process.getuid === 'function'
      ? ['--user', `${process.getuid()}:${process.getgid()}`]
      : [];
  const envArgs = Object.entries({ ...params, SUMMARY_PATH: `/results/${name}.json` }).flatMap(
    ([key, value]) => ['-e', `${key}=${value}`],
  );
  const args = [
    'run',
    '--rm',
    '--name',
    container,
    '--network',
    NETWORK,
    '--security-opt',
    'no-new-privileges:true',
    '--cap-drop',
    'ALL',
    '--memory',
    '2g',
    '--mount',
    `type=bind,source=${K6_SCRIPTS},target=/scripts,readonly`,
    '--mount',
    `type=bind,source=${resultsDir},target=/results`,
    ...userArgs,
    // Nilai secret diambil dari environment proses docker, tidak tertulis di argumen.
    '-e',
    'CLIENT_SECRET',
    ...envArgs,
    K6_IMAGE,
    'run',
    '/scripts/load.js',
  ];
  const child = spawn('docker', args, {
    cwd: root,
    env: { ...process.env, CLIENT_SECRET: env.E2E_CONSUMER_SECRET },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeK6 = container;
  const out = createWriteStream(logFile);
  child.stdout.pipe(out, { end: false });
  child.stderr.pipe(out, { end: false });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      out.end();
      activeK6 = null;
      if (!existsSync(summaryFile)) {
        reject(new Error(`k6 ${name} selesai (kode ${code}) tanpa ringkasan; lihat ${logFile}`));
        return;
      }
      resolve({ code, summary: JSON.parse(readFileSync(summaryFile, 'utf8')), logFile });
    });
  });
  // Bila PoC gagal sebelum menunggu k6, penolakan tetap tertangani dan dicatat di sini.
  pendingK6 = done.catch((error) => log(`  k6 ${name}: ${error.message}`));
  return { done, startedAt: Date.now() };
}

/** Menghentikan k6 yang masih berjalan setelah PoC gagal, agar beban tidak menumpuk. */
async function stopK6() {
  if (activeK6) run('docker', ['rm', '-f', activeK6]);
  await pendingK6;
}

async function at(startedAt, seconds) {
  const wait = startedAt + seconds * 1000 - Date.now();
  if (wait > 0) await sleep(wait);
}

const nonOk = (summary) =>
  summary.status['401'] +
  summary.status['403'] +
  summary.status['429'] +
  summary.status['5xx'] +
  summary.status.other;

// ------------------------------------------------------------------------ PoC
function checkApisix() {
  const result = run('node', ['scripts/gen-apisix.mjs', '--check']);
  return { status: result.status, message: `${result.stderr}${result.stdout}`.trim() };
}

async function poc6() {
  if (!existsSync(CONTRACTS_DIST)) {
    throw new Error('packages/contracts/dist belum ada: jalankan corepack pnpm build:packages.');
  }
  const original = readFileSync(REPO_APISIX, 'utf8');
  const before = checkApisix();
  const pattern = 'rate: ${{APISIX_DATA_RATE:=50}}';
  if (!original.includes(pattern)) throw new Error(`Pola "${pattern}" tidak ada di apisix.yaml.`);
  // Perubahan darurat yang realistis: batas laju dinaikkan langsung di berkas, tanpa katalog.
  const tampered = original.replace(pattern, 'rate: ${{APISIX_DATA_RATE:=500}}');
  restoreRepoApisix = () => writeFileSync(REPO_APISIX, original);
  let drift;
  try {
    writeFileSync(REPO_APISIX, tampered);
    drift = checkApisix();
  } finally {
    restoreRepoApisix();
    restoreRepoApisix = null;
  }
  const after = checkApisix();
  const passed = before.status === 0 && drift.status === 1 && after.status === 0;
  return {
    passed,
    summary: `check:apisix: bersih ${before.status}, setelah ubah manual ${drift.status}, setelah pulih ${after.status}`,
    evidence: {
      command: 'pnpm check:apisix (node scripts/gen-apisix.mjs --check), langkah job static CI',
      manual_edit: 'limit-req rate data 50 → 500 langsung di infra/apisix/apisix.yaml',
      exit_before: before.status,
      exit_after_edit: drift.status,
      message_after_edit: drift.message,
      exit_after_restore: after.status,
    },
  };
}

async function poc2() {
  const consumer = await clientToken(REALM, CLIENT.consumer);
  const control = await throughGateway(DATA_PATH, { token: consumer });
  const noAudience = await clientToken(REALM, CLIENT.noAudience);
  const portal = await clientToken(PORTAL_REALM, CLIENT.portalAdmin, env.E2E_ADMIN_SECRET);
  const cases = {
    tanpa_aud_api_hub_data: {
      aud: [decodeJwt(noAudience).payload.aud ?? []].flat(),
      ...(await throughGateway(DATA_PATH, { token: noAudience })),
    },
    realm_apihub_portal: {
      iss: decodeJwt(portal).payload.iss,
      ...(await throughGateway(DATA_PATH, { token: portal })),
    },
  };
  const evidence = {
    kontrol_token_sah: { status: control.result.status, reached_upstream: control.reachedUpstream },
  };
  let passed = control.result.status === 200 && control.reachedUpstream === 1;
  for (const [name, { result, reachedUpstream, ...meta }] of Object.entries(cases)) {
    const problem = problemCheck(result, 401, 'INVALID_TOKEN');
    passed &&= result.status === 401 && reachedUpstream === 0;
    evidence[name] = { ...meta, reached_upstream: reachedUpstream, ...problem };
  }
  return {
    passed,
    summary: `aud lain: ${evidence.tanpa_aud_api_hub_data.status}, realm portal: ${evidence.realm_apihub_portal.status}; 0 request sampai upstream`,
    evidence,
  };
}

async function poc3() {
  const consumer = await clientToken(REALM, CLIENT.consumer);
  const control = await throughGateway(DATA_PATH, { token: consumer });
  const other = await ensureOtherScopeClient();
  const noScope = await clientToken(REALM, CLIENT.noScope);
  const cases = {
    scope_endpoint_lain: {
      scope: other.scope,
      ...(await throughGateway(DATA_PATH, { token: other.token })),
    },
    tanpa_scope_data: {
      scope: decodeJwt(noScope).payload.scope ?? '',
      ...(await throughGateway(DATA_PATH, { token: noScope })),
    },
  };
  const evidence = {
    kontrol_token_sah: { status: control.result.status, reached_upstream: control.reachedUpstream },
  };
  let passed = control.result.status === 200 && control.reachedUpstream === 1;
  for (const [name, { result, reachedUpstream, ...meta }] of Object.entries(cases)) {
    const problem = problemCheck(result, 403, 'INSUFFICIENT_SCOPE');
    passed &&= result.status === 403 && reachedUpstream === 0;
    evidence[name] = {
      ...meta,
      reached_upstream: reachedUpstream,
      www_authenticate: result.headers.get('www-authenticate'),
      ...problem,
    };
  }
  return {
    passed,
    summary: `scope ${OTHER_SCOPE}: ${evidence.scope_endpoint_lain.status}, tanpa scope data: ${evidence.tanpa_scope_data.status}; 0 request sampai upstream`,
    evidence,
  };
}

async function poc5() {
  const plan = durations.reload;
  const original = readFileSync(APISIX_COPY, 'utf8');
  if (!/routes:\r?\n[\s\S]*#END\s*$/.test(original)) {
    throw new Error('Salinan apisix.yaml tidak diakhiri bagian routes dan penanda #END.');
  }
  const nonce = randomUUID().slice(0, 8);
  const routePath = `/poc/reload-${nonce}`;
  const block = [
    `  - id: 'poc-reload-${nonce}'`,
    `    uri: '${routePath}'`,
    '    methods:',
    "      - 'GET'",
    "    upstream_id: 'data-service'",
    '#END',
    '',
  ].join('\n');
  const modified = original.replace(/#END\s*$/, block);
  const since = new Date().toISOString();
  const k6 = startK6('poc5-reload', {
    RATE: 50,
    DURATION: `${plan.durationS}s`,
    TARGET: INTERNAL_TARGET,
    TOKEN_URL: INTERNAL_TOKEN_URL,
    CLIENTS: CLIENT.consumer,
    TOKEN_REFRESH_S: 30,
  });

  const poll = async (expected) => {
    const started = Date.now();
    await waitFor(
      `Rute ${routePath} berstatus ${expected}`,
      async () => (await gateway(routePath)).status === expected || 'belum',
      30_000,
      100,
    );
    return (Date.now() - started) / 1000;
  };

  await at(k6.startedAt, plan.applyAtS);
  if ((await gateway(routePath)).status !== 404)
    throw new Error(`${routePath} sudah ada sebelum diubah.`);
  writeFileSync(APISIX_COPY, modified);
  const applyS = await poll(200);
  log(`  rute baru berlaku setelah ${applyS.toFixed(2)} detik`);
  await at(k6.startedAt, plan.revertAtS);
  writeFileSync(APISIX_COPY, original);
  const revertS = await poll(404);
  log(`  rute dihapus berlaku setelah ${revertS.toFixed(2)} detik`);
  const { summary } = await k6.done;
  const errors = apisixErrorLines(since);
  const failures = nonOk(summary);
  const passed =
    applyS <= RELOAD_LIMIT_S && revertS <= RELOAD_LIMIT_S && failures === 0 && errors.length === 0;
  return {
    passed,
    summary: `rute baru ${applyS.toFixed(2)} s, rute dihapus ${revertS.toFixed(2)} s; ${summary.status.ok} request 200, ${failures} gagal, ${errors.length} baris error log`,
    evidence: {
      change: `tambah lalu hapus rute ${routePath} di salinan apisix.yaml yang dipasang read-only`,
      apply_seconds: round(applyS, 2),
      revert_seconds: round(revertS, 2),
      poll_interval_ms: 100,
      load: summary,
      apisix_error_lines: errors.slice(0, 10),
    },
  };
}

async function poc1() {
  const plan = durations.rotation;
  const keys = (await admin('GET', '/keys')).body;
  const oldKid = keys.active?.RS256;
  const oldProvider = keys.keys.find((key) => key.kid === oldKid)?.providerId;
  if (!oldKid || !oldProvider) throw new Error('Kunci RS256 aktif realm tidak ditemukan.');
  const realmId = (await admin('GET', '')).body.id;
  // Token berumur 1200 detik dengan kunci lama: dipakai setelah kunci lama dipensiunkan.
  const oldLongLived = await clientToken(REALM, CLIENT.longLived);
  const jwksBefore = await keycloakJwksRequests();

  const k6 = startK6('poc1-rotation', {
    RATE: 50,
    DURATION: `${plan.warmS + plan.retireAfterS + plan.tailS}s`,
    TARGET: INTERNAL_TARGET,
    TOKEN_URL: INTERNAL_TOKEN_URL,
    CLIENTS: CLIENT.consumer,
    TOKEN_REFRESH_S: plan.refreshS,
    OLD_KID: oldKid,
  });

  await at(k6.startedAt, plan.warmS);
  const added = await admin('POST', '/components', {
    name: `poc-rsa-rotasi-${Date.now()}`,
    providerId: 'rsa-generated',
    providerType: 'org.keycloak.keys.KeyProvider',
    parentId: realmId,
    config: {
      priority: ['200'],
      enabled: ['true'],
      active: ['true'],
      algorithm: ['RS256'],
      keySize: ['2048'],
    },
  });
  const addedAt = new Date().toISOString();
  const newKid = decodeJwt(await clientToken(REALM, CLIENT.consumer)).header.kid;
  log(`  kunci baru aktif (kid ${newKid.slice(0, 12)}…), kunci lama ${oldKid.slice(0, 12)}…`);

  await at(k6.startedAt, plan.warmS + plan.retireAfterS);
  const component = (await admin('GET', `/components/${oldProvider}`)).body;
  component.config = { ...component.config, active: ['false'], enabled: ['false'] };
  await admin('PUT', `/components/${oldProvider}`, component);
  const retiredAt = new Date().toISOString();
  const kidsAfterRetire = await jwksKids();
  log('  kunci lama dipensiunkan (dinonaktifkan, keluar dari JWKS)');
  const retiredKeyProbe = await gateway(DATA_PATH, { token: oldLongLived });

  const { summary } = await k6.done;
  const jwksAfter = await keycloakJwksRequests();

  // Observasi keamanan: kid acak memaksa gateway mengambil ulang JWKS (lua-resty-openidc).
  const probes = 20;
  const jwksBeforeProbe = await keycloakJwksRequests();
  const statuses = [];
  const { payload } = decodeJwt(await clientToken(REALM, CLIENT.consumer));
  for (let index = 0; index < probes; index += 1) {
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: randomUUID() }),
    ).toString('base64url');
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const forged = `${header}.${body}.${randomBytes(256).toString('base64url')}`;
    statuses.push((await gateway(DATA_PATH, { token: forged })).status);
  }
  const jwksAfterProbe = await keycloakJwksRequests();

  const passed = summary.status['401'] === 0 && summary.kid.new_ok > 0 && newKid !== oldKid;
  return {
    passed,
    summary: `${summary.status.ok} request 200 (kid lama ${summary.kid.old_ok}, kid baru ${summary.kid.new_ok}), 401: ${summary.status['401']}, gagal lain: ${nonOk(summary) - summary.status['401']}`,
    evidence: {
      sequence: {
        old_kid: oldKid,
        new_kid: newKid,
        new_key_added_at: addedAt,
        new_key_component: createdId(added),
        old_key_retired_at: retiredAt,
        retire_after_seconds: plan.retireAfterS,
        old_kid_in_jwks_after_retire: kidsAfterRetire.includes(oldKid),
      },
      load: summary,
      keycloak_jwks_requests_during_run: jwksAfter - jwksBefore,
      observation_retired_key_token: {
        note: 'token kid lama belum kedaluwarsa (client 1200 s) dikirim setelah kunci lama keluar dari JWKS',
        status: retiredKeyProbe.status,
      },
      observation_unknown_kid: {
        requests: probes,
        statuses: [...new Set(statuses)],
        keycloak_jwks_requests: jwksAfterProbe - jwksBeforeProbe,
      },
    },
  };
}

async function poc4() {
  const plan = durations.overhead;
  const coldStart = await coldStartObservation(plan.rate);
  // Pemanasan warmS detik tidak ikut diukur: kriteria LT-02 adalah overhead kondisi tunak.
  const k6 = startK6('poc4-overhead', {
    RATE: plan.rate,
    DURATION: `${plan.warmS + plan.durationS}s`,
    TARGET: INTERNAL_TARGET,
    TOKEN_URL: INTERNAL_TOKEN_URL,
    CLIENTS: CLIENT.consumer,
    TOKEN_REFRESH_S: 60,
    // VU dialokasikan di muka agar lonjakan latensi ±1 detik tidak membuat k6 membuat VU baru
    // (iterasi terlewat) di tengah pengukuran.
    VUS: 300,
    MAX_VUS: 600,
  });
  await at(k6.startedAt, plan.warmS);
  const before = await apisixLatencyBuckets();
  const jwksBefore = await keycloakJwksRequests();
  await at(k6.startedAt, plan.warmS + plan.durationS / 2);
  const midRun = {
    apisix: containerStats(`${PROJECT}-apisix`),
    upstream: containerStats(`${PROJECT}-upstream`),
    k6: containerStats(`${PROJECT}-k6-poc4-overhead`),
  };
  const { summary } = await k6.done;
  const latency = latencySummary(before, await apisixLatencyBuckets());
  const jwksDuring = (await keycloakJwksRequests()) - jwksBefore;
  const p95 = latency.apisix.p95_ms;
  const valid = summary.dropped_iterations === 0 && nonOk(summary) === 0;
  const passed = valid && p95 !== null && p95 <= LATENCY_LIMIT_MS;
  return {
    passed,
    summary: `p95 apisix ${p95} ms (p50 ${latency.apisix.p50_ms}, p99 ${latency.apisix.p99_ms}); ${latency.apisix.count} request, ${summary.dropped_iterations} iterasi terlewat, ${nonOk(summary)} gagal`,
    evidence: {
      rate_rps: plan.rate,
      achieved_rps: round(latency.apisix.count / plan.durationS, 1),
      warmup_s: plan.warmS,
      duration_s: plan.durationS,
      keycloak_jwks_requests_during_measurement: jwksDuring,
      upstream_fixed_latency_ms: Number(env.POC_UPSTREAM_LATENCY_MS || 20),
      quantile_method:
        'interpolasi linear di dalam bucket histogram (gaya histogram_quantile). Type upstream dan request kasar karena hampir semua sampel jatuh di bucket 20–50 ms; latensi klien k6 (load.client_latency_ms) lebih teliti untuk keduanya.',
      latency_ms: latency,
      mid_run_container_stats: midRun,
      load: summary,
      valid_run: valid,
      observation_cold_start: coldStart,
    },
  };
}

/**
 * Observasi: APISIX baru di-restart (cache discovery dan JWKS kosong) langsung menerima beban
 * penuh. Setiap worker mengambil JWKS sendiri-sendiri tanpa penggabungan request; dicatat
 * terpisah dari pengukuran tunak PoC-4.
 */
async function coldStartObservation(rate) {
  const container = `${PROJECT}-apisix`;
  mustRun('docker', ['restart', container]);
  await waitHealthy(container, 120_000);
  const jwksBefore = await keycloakJwksRequests();
  const k6 = startK6('poc4-cold-start', {
    RATE: rate,
    DURATION: '15s',
    TARGET: INTERNAL_TARGET,
    TOKEN_URL: INTERNAL_TOKEN_URL,
    CLIENTS: CLIENT.consumer,
    TOKEN_REFRESH_S: 60,
    // VU dialokasikan di muka agar lonjakan latensi ±1 detik tidak membuat k6 membuat VU baru
    // (iterasi terlewat) di tengah pengukuran.
    VUS: 300,
    MAX_VUS: 600,
  });
  const { summary } = await k6.done;
  return {
    load: `${rate} RPS selama 15 detik tepat setelah APISIX di-restart`,
    status: summary.status,
    dropped_iterations: summary.dropped_iterations,
    client_latency_ms: summary.client_latency_ms,
    keycloak_jwks_requests: (await keycloakJwksRequests()) - jwksBefore,
  };
}

async function poc7() {
  const plan = durations.outage;
  const container = `${PROJECT}-keycloak`;
  const k6 = startK6('poc7-keycloak-down', {
    RATE: 50,
    DURATION: `${plan.warmS + plan.outageS + plan.tailS}s`,
    TARGET: INTERNAL_TARGET,
    TOKEN_URL: INTERNAL_TOKEN_URL,
    CLIENTS: `${CLIENT.consumer},${CLIENT.longLived}`,
    TOKEN_REFRESH_S: plan.refreshS,
  });
  await at(k6.startedAt, plan.warmS);
  mustRun('docker', ['stop', container]);
  const stoppedAt = new Date().toISOString();
  log(`  Keycloak dihentikan ${plan.outageS} detik`);
  let tokenDuringOutage = 'tidak dicoba';
  try {
    await clientToken(REALM, CLIENT.consumer);
    tokenDuringOutage = 'berhasil (Keycloak masih hidup?)';
  } catch (error) {
    tokenDuringOutage = `gagal seperti diharapkan: ${error.message}`;
  }
  await at(k6.startedAt, plan.warmS + plan.outageS);
  mustRun('docker', ['start', container]);
  const startedAt = new Date().toISOString();
  log('  Keycloak dinyalakan kembali');
  // Status container sehat belum berarti token terbit (Keycloak sempat membalas 503).
  const tokenReady = waitFor(
    'Token terbit setelah Keycloak hidup kembali',
    async () => typeof (await clientToken(REALM, CLIENT.consumer)) === 'string',
    240_000,
    1_000,
  );
  const { summary } = await k6.done;
  const tokenReadyS = round((await tokenReady) / 1000, 1);
  await waitHealthy(container, 240_000);
  const fresh = summary.freshness;
  const passed = fresh.fresh_fail === 0 && fresh.fresh_ok > 0 && summary.token.fail > 0;
  return {
    passed,
    summary: `token belum kedaluwarsa: ${fresh.fresh_ok} diterima, ${fresh.fresh_fail} ditolak; token kedaluwarsa: ${fresh.expired_fail} ditolak, ${fresh.expired_ok} diterima`,
    evidence: {
      keycloak_stopped_at: stoppedAt,
      keycloak_started_at: startedAt,
      token_ready_after_start_s: tokenReadyS,
      outage_seconds: plan.outageS,
      token_request_during_outage: tokenDuringOutage,
      clients: { [CLIENT.consumer]: '300 s', [CLIENT.longLived]: '1200 s' },
      load: summary,
    },
  };
}

async function poc8() {
  const consumer = await clientToken(REALM, CLIENT.consumer);
  const noScope = await clientToken(REALM, CLIENT.noScope);
  const noAudience = await clientToken(REALM, CLIENT.noAudience);
  const [header, payload] = consumer.split('.');
  const badSignature = `${header}.${payload}.${randomBytes(256).toString('base64url')}`;
  const injectedHeader = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'poc"\r\nX-Poc-Injected: 1' }),
  ).toString('base64url');
  const injected = `${injectedHeader}.${payload}.${randomBytes(256).toString('base64url')}`;

  const cases = [];
  const add = (name, result, status, code, extra = {}) => {
    cases.push({ name, ...problemCheck(result, status, code), ...extra });
  };
  const withId = (id) => ({ 'X-Request-ID': id });
  // Nilai tetap dari exit-transformer: error_description openid-connect (teks pustaka, kid
  // kiriman klien) tidak boleh sampai ke klien.
  const challenge = (result, error) => {
    const value = result.headers.get('www-authenticate');
    const expected = error
      ? `Bearer realm="apihub-clients", error="${error}"`
      : 'Bearer realm="apihub-clients"';
    return { www_authenticate: value, www_authenticate_fixed: value === expected };
  };

  let result = await gateway(DATA_PATH, { headers: withId('poc8-tanpa-token-0001') });
  add('401 tanpa token', result, 401, 'INVALID_TOKEN', {
    request_id_echoed: result.body?.request_id === 'poc8-tanpa-token-0001',
    ...challenge(result, null),
  });
  result = await gateway(DATA_PATH, { token: badSignature });
  add('401 tanda tangan rusak', result, 401, 'INVALID_TOKEN', challenge(result, 'invalid_token'));
  result = await gateway(DATA_PATH, { token: noAudience });
  add(
    '401 audience lain (403 plugin diubah exit-transformer)',
    result,
    401,
    'INVALID_TOKEN',
    challenge(result, 'invalid_token'),
  );
  result = await gateway(DATA_PATH, { token: injected });
  add('401 kid berisi CRLF dan tanda kutip', result, 401, 'INVALID_TOKEN', {
    injected_header_present: result.headers.get('x-poc-injected') !== null,
    ...challenge(result, 'invalid_token'),
  });
  result = await gateway(DATA_PATH, { token: noScope });
  add(
    '403 scope kurang',
    result,
    403,
    'INSUFFICIENT_SCOPE',
    challenge(result, 'insufficient_scope'),
  );
  result = await gateway(DATA_PATH, { token: noScope, headers: withId('bukan id sah!') });
  add('X-Request-ID tidak sah diganti gateway', result, 403, 'INSUFFICIENT_SCOPE', {
    request_id_replaced: result.body?.request_id !== 'bukan id sah!',
  });

  // Rute health (limit-req 10 rps, burst 20 per IP) dibanjiri paralel sampai 429.
  const flood = await Promise.all(
    Array.from({ length: 60 }, () => gateway('/api/health', { timeoutMs: 10_000 })),
  );
  const limited = flood.find((response) => response.status === 429);
  if (limited) {
    add('429 batas laju gateway', limited, 429, 'RATE_LIMITED', {
      retry_after: limited.headers.get('retry-after'),
      rejected_of_60: flood.filter((response) => response.status === 429).length,
    });
  } else {
    cases.push({ name: '429 batas laju gateway', ok: false, failed_checks: ['tidak ada 429'] });
  }

  const limitOrder = await limitOrderObservation(consumer);

  // Galat 5xx buatan gateway sendiri: dinilai bersama plugin lokal apihub-problem.
  result = await gateway(DATA_PATH, { token: consumer, headers: { 'X-Poc-Behavior': 'reset' } });
  add('502 koneksi upstream diputus (apihub-problem)', result, 502, 'UPSTREAM_ERROR');
  result = await gateway(DATA_PATH, {
    token: consumer,
    headers: { 'X-Poc-Behavior': 'slow' },
    timeoutMs: 30_000,
  });
  add('504 upstream melewati timeout baca 8 s (apihub-problem)', result, 504, 'UPSTREAM_TIMEOUT');

  // Upstream mati: kode yang dipakai gateway dicatat; status dan code harus berpasangan.
  const upstreamContainer = `${PROJECT}-upstream`;
  mustRun('docker', ['stop', upstreamContainer]);
  try {
    result = await gateway(DATA_PATH, { token: consumer, timeoutMs: 30_000 });
    const expectedCode = {
      502: 'UPSTREAM_ERROR',
      503: 'UPSTREAM_UNAVAILABLE',
      504: 'UPSTREAM_TIMEOUT',
    }[result.status];
    add('5xx upstream mati (apihub-problem)', result, result.status, expectedCode ?? 'UPSTREAM_*', {
      retry_after: result.headers.get('retry-after'),
    });
  } finally {
    mustRun('docker', ['start', upstreamContainer]);
  }
  await waitHealthy(upstreamContainer, 60_000);
  const recovery = await waitFor(
    'Gateway pulih setelah upstream hidup',
    async () => (await gateway(DATA_PATH, { token: consumer })).status === 200 || 'belum 200',
    120_000,
  ).then(
    (ms) => `${(ms / 1000).toFixed(1)} detik`,
    (error) => `tidak pulih: ${error.message}`,
  );

  const required = cases.filter(
    (item) => /^(401|403|429)/.test(item.name) || item.name.startsWith('X-'),
  );
  const passed =
    required.every((item) => item.ok) &&
    cases.every((item) => item.injected_header_present !== true) &&
    cases.every((item) => item.www_authenticate_fixed !== false) &&
    cases.every((item) => item.request_id_echoed !== false) &&
    cases.every((item) => item.request_id_replaced !== false);
  const extended = cases.filter((item) => item.name.startsWith('5'));
  return {
    passed,
    summary: `${required.filter((item) => item.ok).length}/${required.length} kasus 401/403/429 sesuai; 5xx apihub-problem ${extended.filter((item) => item.ok).length}/${extended.length}`,
    evidence: {
      cases,
      gateway_recovery_after_upstream_start: recovery,
      observation_limit_req_order: limitOrder,
    },
  };
}

const statusCounts = (responses) =>
  responses.reduce((counts, response) => {
    counts[response.status] = (counts[response.status] ?? 0) + 1;
    return counts;
  }, {});

/**
 * Observasi urutan fase: openid-connect (fase rewrite) berjalan sebelum limit-req (fase access),
 * sehingga request yang ditolak autentikasi tidak ikut dihitung batas laju per IP. Batas rute
 * data diturunkan sementara di salinan apisix.yaml (dimuat ulang ±0,5 detik, PoC-5), dipulihkan.
 */
async function limitOrderObservation(token) {
  const original = readFileSync(APISIX_COPY, 'utf8');
  const lowered = original
    .replace('rate: ${{APISIX_DATA_RATE:=50}}', 'rate: 5')
    .replace('burst: ${{APISIX_DATA_BURST:=100}}', 'burst: 5');
  if (lowered === original) throw new Error('Pola limit-req rute data tidak ada di apisix.yaml.');
  writeFileSync(APISIX_COPY, lowered);
  try {
    await sleep(3_000);
    const burst = async (init) =>
      statusCounts(
        await Promise.all(
          Array.from({ length: 40 }, () => gateway(DATA_PATH, { timeoutMs: 10_000, ...init })),
        ),
      );
    return {
      route_limit: 'rate 5, burst 5 per IP (sementara)',
      without_token_40_parallel: await burst({}),
      valid_token_40_parallel: await burst({ token }),
    };
  } finally {
    writeFileSync(APISIX_COPY, original);
    await sleep(3_000);
  }
}

const RUNNERS = {
  'PoC-1': poc1,
  'PoC-2': poc2,
  'PoC-3': poc3,
  'PoC-4': poc4,
  'PoC-5': poc5,
  'PoC-6': poc6,
  'PoC-7': poc7,
  'PoC-8': poc8,
};

// ------------------------------------------------------------------------ laporan
function environmentInfo() {
  const info = run('docker', [
    'info',
    '--format',
    '{{.ServerVersion}}|{{.NCPU}}|{{.MemTotal}}|{{.OperatingSystem}}',
  ]).stdout.trim();
  const [server, cpus, memory, osName] = info.split('|');
  return {
    host: `${os.type()} ${os.release()}, ${os.cpus().length} CPU logis (${os.cpus()[0]?.model ?? '?'}), RAM ${(os.totalmem() / 2 ** 30).toFixed(1)} GiB`,
    docker: `Docker ${server} (${osName}), VM ${cpus} CPU, ${(Number(memory) / 2 ** 30).toFixed(1)} GiB`,
    compose: run('docker', ['compose', 'version', '--short']).stdout.trim(),
    images: { apisix: APISIX_IMAGE, keycloak: KEYCLOAK_IMAGE, k6: K6_IMAGE },
    limits: 'apisix cpus 1.0 mem 512m; keycloak cpus 2.0; upstream tiruan cpus 1.0',
    node: process.version,
  };
}

function writeReport(results, startedAt) {
  const report = {
    adr: 'ADR-001',
    mode,
    started_at: startedAt,
    finished_at: new Date().toISOString(),
    environment: environmentInfo(),
    results,
  };
  writeFileSync(join(resultsDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const verdict = (item) =>
    item.passed === true ? 'Lulus' : item.passed === false ? 'GAGAL' : 'Galat harness';
  const lines = [
    `# Hasil PoC ADR-001 (${mode === 'full' ? 'durasi penuh' : 'uji asap --quick'})`,
    '',
    `- Mulai: ${startedAt}; selesai: ${report.finished_at}`,
    `- Host: ${report.environment.host}`,
    `- ${report.environment.docker}; Compose ${report.environment.compose}`,
    `- Image: ${Object.values(report.environment.images).join(', ')}`,
    '',
    '| ID | Kriteria | Hasil | Ringkasan |',
    '| --- | --- | --- | --- |',
    ...results.map(
      (item) => `| ${item.id} | ${CRITERIA[item.id]} | ${verdict(item)} | ${item.summary} |`,
    ),
    '',
  ];
  for (const item of results) {
    lines.push(
      `## ${item.id} ${TITLES[item.id]}`,
      '',
      '```json',
      JSON.stringify(item.evidence, null, 2),
      '```',
      '',
    );
  }
  writeFileSync(join(resultsDir, 'report.md'), lines.join('\n'));
}

// ------------------------------------------------------------------------ main
function abort(signal) {
  console.error(`\n✖ Dihentikan (${signal}); membersihkan...`);
  restoreRepoApisix?.();
  try {
    stackDown();
  } finally {
    process.exit(130);
  }
}

async function main() {
  const startedAt = new Date().toISOString();
  mustRun('docker', ['compose', 'version']);
  prepareWorkspace();
  log(`PoC ADR-001 mode ${mode}: ${selected.join(', ')}. Hasil: ${resultsDir}`);
  process.once('SIGINT', () => abort('SIGINT'));
  process.once('SIGTERM', () => abort('SIGTERM'));
  await checkPorts();
  const needsStack = selected.some((id) => id !== 'PoC-6');
  const results = [];
  try {
    if (needsStack) await stackUp();
    for (const id of selected) {
      log(`${id} ${TITLES[id]}...`);
      try {
        const outcome = await RUNNERS[id]();
        results.push({ id, ...outcome });
        log(`${id}: ${outcome.passed ? 'LULUS' : 'GAGAL'} — ${outcome.summary}`);
      } catch (error) {
        await stopK6();
        results.push({
          id,
          passed: null,
          summary: `galat harness: ${error.message}`,
          evidence: {},
        });
        log(`${id}: GALAT HARNESS — ${error.message}`);
      }
      writeReport(results, startedAt);
    }
  } finally {
    if (needsStack) stackDown();
  }
  writeReport(results, startedAt);
  console.log(`\nLaporan: ${join(resultsDir, 'report.md')}`);
  for (const item of results) {
    console.log(
      `  ${item.passed === true ? '✔' : '✖'} ${item.id} ${TITLES[item.id]}: ${item.summary}`,
    );
  }
  process.exit(results.every((item) => item.passed === true) ? 0 : 1);
}

await main();
