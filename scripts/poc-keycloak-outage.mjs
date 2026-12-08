#!/usr/bin/env node
// Uji ulang PoC-7 ADR-001 dengan Data Service dan Management API di jalur (temuan T-1,
// docs/poc/ADR-001-hasil-poc.md §5). Berjalan terhadap stack Compose `ci` yang sudah hidup
// (./run.sh ci-up) dan dibangun dari kode yang diuji. Container Keycloak dihentikan lebih lama
// dari umur set kunci JWKS kedua layanan (600 detik, packages/jwks) sambil mengirim request
// bertoken sah lewat gateway, langsung ke Data Service, dan ke Management API. Hanya modul bawaan
// Node; butuh Docker CLI.
//
// Pemakaian (dari root repositori):
//   node scripts/poc-keycloak-outage.mjs                 Keycloak mati 720 detik (±16 menit total)
//   node scripts/poc-keycloak-outage.mjs --outage-s 780  durasi mati lain (660–790 detik)
// Hasil: .poc/keycloak-outage/results/<waktu>/report.json dan report.md. Keluar 1 bila ada
// kriteria gagal. Client Keycloak uji dihapus dan grant-nya dicabut di akhir.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const ENV_FILE = join(root, '.env.ci');

const GATEWAY = 'http://localhost:18380';
const DATA_SERVICE = 'http://127.0.0.1:18384';
const MANAGEMENT = 'http://127.0.0.1:18383/management/v1';
const KEYCLOAK_ADMIN = 'http://127.0.0.1:18381';
const CONTAINER = {
  keycloak: 'apihub-ci-keycloak',
  dataService: 'apihub-ci-data-service',
  management: 'apihub-ci-management-api',
};
const DATA_PATH = '/api/v1/publications';
const CLIENTS_REALM = 'apihub-clients';
const PORTAL_REALM = 'apihub-portal';
const CONTROL_CLIENT = 'e2e-consumer-production';
const ADMIN_CLIENT = 'apihub-e2e';
const DATA_SCOPE = 'publication.records.read';
const FIELDS = [
  'organization_ids',
  'publication_id',
  'publication_type',
  'publication_year',
  'title',
  'updated_at',
];

// Umur token uji: di bawah batas Data Service (MAX_TOKEN_LIFETIME_SECONDS 900) dan di atas umur
// set kunci JWKS (600 detik), sehingga token masih sah saat kedua layanan memakai set basi.
const TOKEN_LIFESPAN_S = 840;
const JWKS_MAX_AGE_S = 600;
const JWKS_COOLDOWN_S = 30;
// Toleransi jam verifikasi Data Service (CLOCK_TOLERANCE_SECONDS) ditambah 2 detik.
const EXPIRED_AFTER_S = 32;
const RECOVERY_TIMEOUT_S = 300;
// Celah antar-tick lebih dari ini berarti host tertidur atau proses ditangguhkan: run tidak sah.
const MAX_TICK_LAG_S = 20;

// ------------------------------------------------------------------------ argumen
const argv = process.argv.slice(2);
let outageS = 720;
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] === '--outage-s' && argv[index + 1] !== undefined) {
    outageS = Number(argv[index + 1]);
    index += 1;
  } else {
    fail(`Argumen tidak dikenal: ${argv[index]}`);
  }
}
const minOutageS = JWKS_MAX_AGE_S + JWKS_COOLDOWN_S + 30;
const maxOutageS = TOKEN_LIFESPAN_S - 50;
if (!Number.isInteger(outageS) || outageS < minOutageS || outageS > maxOutageS) {
  fail(`--outage-s harus bilangan bulat ${minOutageS}–${maxOutageS}.`);
}

// ------------------------------------------------------------------------ utilitas
function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (message) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
const nowS = () => Date.now() / 1000;

/**
 * Docker CLI tanpa memblokir event loop. Versi sinkron (spawnSync) menahan loop ±2 detik per
 * `docker exec` di Windows: socket keep-alive ke Data Service yang ditutup server selama itu
 * (Keep-Alive: timeout=5) dipakai ulang klien uji dan gagal "other side closed".
 */
function docker(args) {
  return new Promise((resolve, reject) => {
    execFile('docker', args, { cwd: root, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) {
        const detail = (stderr || error.message).trim().slice(-400);
        reject(new Error(`docker ${args.slice(0, 3).join(' ')}: ${detail}`));
        return;
      }
      resolve(stdout);
    });
  });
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

async function http(url, { timeoutMs = 10_000, ...init } = {}) {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const text = await response.text();
    let body = null;
    try {
      body = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: response.status, headers: response.headers, text, body };
  } catch (error) {
    // Status 0: koneksi gagal atau timeout di sisi klien uji (dicatat sebagai sampel gagal).
    const cause = error.cause instanceof Error ? `: ${error.cause.message}` : '';
    return { status: 0, headers: new Headers(), text: `${error.message}${cause}`, body: null };
  }
}

const bearer = (token) => ({ headers: { Authorization: `Bearer ${token}` } });
const jsonPost = (token, body) => ({
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

function decodePayload(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

// ------------------------------------------------------------------------ Keycloak
let env = {};

async function clientToken(realm, clientId, secret) {
  const result = await http(`${GATEWAY}/realms/${realm}/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: secret,
    }),
  });
  const token = result.body?.access_token;
  if (result.status !== 200 || typeof token !== 'string') {
    throw new Error(`Token ${clientId} gagal diterbitkan: HTTP ${result.status}.`);
  }
  return { token, payload: decodePayload(token) };
}

async function admin(realm, method, path, body) {
  const login = await http(`${KEYCLOAK_ADMIN}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: env.KEYCLOAK_ADMIN_USERNAME,
      password: env.KEYCLOAK_ADMIN_PASSWORD,
    }),
  });
  if (login.status !== 200) throw new Error(`Login admin Keycloak gagal: HTTP ${login.status}.`);
  const result = await http(`${KEYCLOAK_ADMIN}/admin/realms/${realm}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${login.body.access_token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (result.status >= 300 || result.status === 0) {
    throw new Error(`Admin ${method} ${path}: HTTP ${result.status} ${result.text.slice(0, 300)}`);
  }
  return result;
}

async function findClient(realm, clientId) {
  return (await admin(realm, 'GET', `/clients?clientId=${clientId}`)).body[0];
}

/** Client konsumen uji dengan umur token TOKEN_LIFESPAN_S, dibuat lewat Admin REST API. */
async function createOutageClient(clientId) {
  const scopes = (await admin(CLIENTS_REALM, 'GET', '/client-scopes')).body;
  const scopeIds = ['api-hub-data-audience', DATA_SCOPE].map((name) => {
    const id = scopes.find((scope) => scope.name === name)?.id;
    if (!id) throw new Error(`Client scope ${name} tidak ada di realm ${CLIENTS_REALM}.`);
    return id;
  });
  const created = await admin(CLIENTS_REALM, 'POST', '/clients', {
    clientId,
    name: 'Uji Keycloak mati T-1 (dihapus otomatis)',
    protocol: 'openid-connect',
    publicClient: false,
    serviceAccountsEnabled: true,
    standardFlowEnabled: false,
    directAccessGrantsEnabled: false,
    fullScopeAllowed: false,
    clientAuthenticatorType: 'client-secret',
    secret: env.E2E_CONSUMER_SECRET,
    attributes: {
      'access.token.lifespan': String(TOKEN_LIFESPAN_S),
      'client_credentials.use_refresh_token': 'false',
    },
  });
  const id = created.headers.get('location')?.split('/').pop();
  for (const scopeId of scopeIds) {
    await admin(CLIENTS_REALM, 'PUT', `/clients/${id}/default-client-scopes/${scopeId}`);
  }
  return id;
}

/** Mengubah atribut umur token client; `undefined` menghapus atribut (kembali ke bawaan realm). */
async function setTokenLifespan(realm, internalId, value) {
  const client = (await admin(realm, 'GET', `/clients/${internalId}`)).body;
  // Keycloak menghapus atribut yang dikirim dengan string kosong.
  client.attributes = { ...client.attributes, 'access.token.lifespan': value ?? '' };
  await admin(realm, 'PUT', `/clients/${internalId}`, client);
}

// ------------------------------------------------------------------------ metrik layanan
/** Nilai apihub_jwks_refresh_total per outcome dari endpoint metrik di dalam container. */
async function jwksRefreshCounts(container) {
  const text = await docker([
    'exec',
    container,
    'node',
    '-e',
    "fetch('http://127.0.0.1:9464/metrics').then((r)=>r.text()).then((t)=>process.stdout.write(t))",
  ]);
  const counts = {};
  for (const line of text.split('\n')) {
    const match = /^apihub_jwks_refresh_total\{[^}]*outcome="(\w+)"[^}]*\}\s+(\S+)/.exec(line);
    if (match) counts[match[1]] = Number(match[2]);
  }
  return counts;
}

async function containerRunning(container) {
  return (await docker(['inspect', '-f', '{{.State.Running}}', container])).trim() === 'true';
}

// ------------------------------------------------------------------------ jalannya uji
const samples = [];
const events = [];
let stoppedAt = 0;

function event(name, detail = {}) {
  const entry = { at: new Date().toISOString(), t_s: stoppedAt ? round(nowS() - stoppedAt) : null };
  events.push({ ...entry, event: name, ...detail });
  log(`${name}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ''}`);
}

const round = (value) => Math.round(value * 10) / 10;

async function sample(phase, target, tokenName, token, url) {
  const sentAt = nowS();
  const result = await http(url, bearer(token.token));
  samples.push({
    phase,
    target,
    token: tokenName,
    t_s: round(sentAt - stoppedAt),
    exp_in_s: round(token.payload.exp - sentAt),
    status: result.status,
    code: result.body?.code ?? null,
    ...(result.status === 0 ? { error: result.text.slice(0, 200) } : {}),
  });
  return result;
}

function summarize(filter) {
  const byStatus = {};
  for (const item of samples.filter(filter)) {
    const key = item.code ? `${item.status} ${item.code}` : String(item.status);
    byStatus[key] = (byStatus[key] ?? 0) + 1;
  }
  return byStatus;
}

async function main() {
  if (!existsSync(ENV_FILE)) fail('.env.ci belum ada. Jalankan ./run.sh ci-up lebih dulu.');
  env = parseEnv(readFileSync(ENV_FILE, 'utf8'));
  for (const key of [
    'E2E_CONSUMER_SECRET',
    'E2E_ADMIN_SECRET',
    'KEYCLOAK_ADMIN_USERNAME',
    'KEYCLOAK_ADMIN_PASSWORD',
  ]) {
    if (!env[key] || /ganti/i.test(env[key]))
      fail(`${key} kosong atau bernilai contoh di .env.ci.`);
  }
  const resultsDir = join(
    root,
    '.poc',
    'keycloak-outage',
    'results',
    new Date().toISOString().replace(/[:.]/g, '-'),
  );
  mkdirSync(resultsDir, { recursive: true });

  // ---------------------------------------------------------------- prasyarat
  for (const container of Object.values(CONTAINER)) {
    if (!(await containerRunning(container)))
      fail(`${container} tidak berjalan. Jalankan ./run.sh ci-up.`);
  }
  const baseline = {
    dataService: await jwksRefreshCounts(CONTAINER.dataService),
    management: await jwksRefreshCounts(CONTAINER.management),
  };
  for (const [service, counts] of Object.entries(baseline)) {
    if (counts.success === undefined) {
      fail(`${service} tidak mengekspor apihub_jwks_refresh_total: image lama? ./run.sh ci-up`);
    }
  }

  const slug = `poc-t1-outage-${Date.now().toString(36)}`;
  const outageClientId = `${slug}-production`;
  let outageClientInternalId;
  let adminClientInternalId;
  let adminLifespanOriginal;
  let adminLifespanChanged = false;
  let grantId;
  let keycloakStopped = false;
  const criteria = [];

  try {
    // -------------------------------------------------------------- persiapan
    outageClientInternalId = await createOutageClient(outageClientId);
    event('client_dibuat', { client_id: outageClientId, lifespan_s: TOKEN_LIFESPAN_S });

    // Umur token admin Management API dinaikkan sementara agar token sah melewati 600 detik.
    const adminClient = await findClient(PORTAL_REALM, ADMIN_CLIENT);
    adminClientInternalId = adminClient.id;
    adminLifespanOriginal = adminClient.attributes?.['access.token.lifespan'];
    const defaultAdmin = await clientToken(PORTAL_REALM, ADMIN_CLIENT, env.E2E_ADMIN_SECRET);
    const defaultAdminLifespan = defaultAdmin.payload.exp - defaultAdmin.payload.iat;
    await setTokenLifespan(PORTAL_REALM, adminClientInternalId, String(TOKEN_LIFESPAN_S));
    adminLifespanChanged = true;

    const setupAdmin = await clientToken(PORTAL_REALM, ADMIN_CLIENT, env.E2E_ADMIN_SECRET);
    const bootstrap = await http(
      `${MANAGEMENT}/admin/bootstrap-grants`,
      jsonPost(setupAdmin.token, {
        application: {
          slug,
          name: 'Uji Keycloak mati T-1',
          organization_code: 'TRIN',
          purpose: 'Uji ulang PoC-7 ADR-001 dengan Data Service di jalur (temuan T-1).',
          owner_email: 'pemilik-poc-t1@example.org',
        },
        environment: 'production',
        product: 'publication-records',
        scopes: [DATA_SCOPE],
        resources: {
          publications: {
            fields: FIELDS,
            constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
          },
        },
        valid_until: new Date(Date.now() + 86_400_000).toISOString(),
        reason: 'Uji ulang PoC-7 ADR-001 (T-1); dicabut otomatis di akhir uji.',
      }),
    );
    if (bootstrap.status !== 201) {
      throw new Error(`Bootstrap grant: HTTP ${bootstrap.status} ${bootstrap.text.slice(0, 300)}`);
    }
    grantId = bootstrap.body.grant.id;
    event('grant_dibuat', { grant_id: grantId });

    // Token yang dipakai selama Keycloak mati diterbitkan tepat sebelum container dihentikan.
    const outage = await clientToken(CLIENTS_REALM, outageClientId, env.E2E_CONSUMER_SECRET);
    const adminToken = await clientToken(PORTAL_REALM, ADMIN_CLIENT, env.E2E_ADMIN_SECRET);
    const control = await clientToken(CLIENTS_REALM, CONTROL_CLIENT, env.E2E_CONSUMER_SECRET);
    await setTokenLifespan(PORTAL_REALM, adminClientInternalId, adminLifespanOriginal);
    adminLifespanChanged = false;
    const restoredAdmin = await clientToken(PORTAL_REALM, ADMIN_CLIENT, env.E2E_ADMIN_SECRET);
    const restoredLifespan = restoredAdmin.payload.exp - restoredAdmin.payload.iat;
    event('umur_token_admin_dipulihkan', {
      sebelum_s: defaultAdminLifespan,
      sesudah_s: restoredLifespan,
    });
    if (restoredLifespan !== defaultAdminLifespan) {
      throw new Error(`Umur token ${ADMIN_CLIENT} tidak kembali ke ${defaultAdminLifespan} detik.`);
    }
    const lifetimes = {
      outage_s: outage.payload.exp - outage.payload.iat,
      admin_s: adminToken.payload.exp - adminToken.payload.iat,
      control_s: control.payload.exp - control.payload.iat,
    };
    if (lifetimes.outage_s !== TOKEN_LIFESPAN_S || lifetimes.admin_s !== TOKEN_LIFESPAN_S) {
      throw new Error(`Umur token uji tidak sesuai: ${JSON.stringify(lifetimes)}`);
    }

    // Request sah pertama memuat set kunci kedua layanan bila belum ada (dan menunggu snapshot
    // kebijakan grant baru sampai di Data Service).
    const ready = Date.now();
    let warm;
    while (Date.now() - ready < 30_000) {
      warm = await http(`${GATEWAY}${DATA_PATH}`, bearer(outage.token));
      if (warm.status === 200) break;
      await sleep(500);
    }
    if (warm?.status !== 200) throw new Error(`Gateway belum menerima token uji: ${warm?.status}`);
    const warmManagement = await http(`${MANAGEMENT}/grants/${grantId}`, bearer(adminToken.token));
    if (warmManagement.status !== 200) {
      throw new Error(`Management API belum menerima token admin: ${warmManagement.status}`);
    }
    const beforeStop = {
      dataService: await jwksRefreshCounts(CONTAINER.dataService),
      management: await jwksRefreshCounts(CONTAINER.management),
    };

    // -------------------------------------------------------------- Keycloak mati
    await docker(['stop', CONTAINER.keycloak]);
    stoppedAt = nowS();
    keycloakStopped = true;
    event('keycloak_dihentikan', { durasi_rencana_s: outageS, umur_token: lifetimes });

    let tick = 0;
    let tokenAttempts = 0;
    let tokenSuccesses = 0;
    const checkpoints = [];
    while (nowS() - stoppedAt < outageS) {
      const target = stoppedAt + tick;
      const wait = (target - nowS()) * 1000;
      if (wait > 0) await sleep(wait);
      if (-wait / 1000 > MAX_TICK_LAG_S) {
        // Laptop sempat sleep saat uji 8 Des 2026: sampel berhenti 89 menit lalu dinilai salah.
        throw new Error(
          `Tick ${tick} terlambat ${Math.round(-wait / 1000)} detik: host tertidur atau proses ` +
            'ditangguhkan. Run tidak sah; ulangi dengan host tetap menyala.',
        );
      }
      await Promise.all([
        sample('outage', 'gateway', 'outage', outage, `${GATEWAY}${DATA_PATH}`),
        sample('outage', 'data-service', 'outage', outage, `${DATA_SERVICE}${DATA_PATH}`),
        sample('outage', 'data-service', 'control', control, `${DATA_SERVICE}${DATA_PATH}`),
        tick % 5 === 0
          ? sample('outage', 'management', 'admin', adminToken, `${MANAGEMENT}/grants/${grantId}`)
          : undefined,
      ]);
      if (tick % 30 === 0) {
        tokenAttempts += 1;
        try {
          await clientToken(CLIENTS_REALM, outageClientId, env.E2E_CONSUMER_SECRET);
          tokenSuccesses += 1;
        } catch {
          // Diharapkan gagal selama Keycloak mati; jumlahnya dicatat di laporan.
        }
        checkpoints.push({
          t_s: round(nowS() - stoppedAt),
          data_service: await jwksRefreshCounts(CONTAINER.dataService),
          management: await jwksRefreshCounts(CONTAINER.management),
        });
      }
      tick += 1;
    }
    const atRestart = {
      dataService: await jwksRefreshCounts(CONTAINER.dataService),
      management: await jwksRefreshCounts(CONTAINER.management),
    };

    // -------------------------------------------------------------- Keycloak hidup lagi
    await docker(['start', CONTAINER.keycloak]);
    keycloakStopped = false;
    event('keycloak_dijalankan');
    let fresh;
    let freshAdmin;
    let recovered = false;
    const recoveryStart = nowS();
    while (nowS() - recoveryStart < RECOVERY_TIMEOUT_S) {
      const dataToken = fresh ?? outage;
      const managementToken = freshAdmin ?? adminToken;
      await Promise.all([
        sample(
          'recovery',
          'gateway',
          fresh ? 'fresh' : 'outage',
          dataToken,
          `${GATEWAY}${DATA_PATH}`,
        ),
        sample(
          'recovery',
          'data-service',
          fresh ? 'fresh' : 'outage',
          dataToken,
          `${DATA_SERVICE}${DATA_PATH}`,
        ),
        sample(
          'recovery',
          'management',
          freshAdmin ? 'fresh_admin' : 'admin',
          managementToken,
          `${MANAGEMENT}/grants/${grantId}`,
        ),
      ]);
      if (!fresh) {
        try {
          fresh = await clientToken(CLIENTS_REALM, outageClientId, env.E2E_CONSUMER_SECRET);
          freshAdmin = await clientToken(PORTAL_REALM, ADMIN_CLIENT, env.E2E_ADMIN_SECRET);
          event('token_baru_terbit');
        } catch {
          // Keycloak menjawab 503 beberapa puluh detik setelah start (jebakan yang diketahui).
        }
      }
      const ds = await jwksRefreshCounts(CONTAINER.dataService);
      const ma = await jwksRefreshCounts(CONTAINER.management);
      if (
        fresh &&
        ds.success > atRestart.dataService.success &&
        ma.success > atRestart.management.success
      ) {
        recovered = true;
        event('set_kunci_diperbarui', { data_service: ds, management: ma });
        break;
      }
      await sleep(2_000);
    }
    const final = {
      dataService: await jwksRefreshCounts(CONTAINER.dataService),
      management: await jwksRefreshCounts(CONTAINER.management),
    };
    const freshGateway = fresh
      ? await http(`${GATEWAY}${DATA_PATH}`, bearer(fresh.token))
      : { status: null };

    // -------------------------------------------------------------- penilaian
    const valid = (item) => item.exp_in_s > 2;
    const outageData = samples.filter(
      (item) =>
        item.phase === 'outage' &&
        item.token === 'outage' &&
        (item.target === 'gateway' || item.target === 'data-service') &&
        valid(item),
    );
    const staleWindow = outageData.filter((item) => item.t_s >= JWKS_MAX_AGE_S);
    const outageAdmin = samples.filter(
      (item) => item.phase === 'outage' && item.token === 'admin' && valid(item),
    );
    const controlValid = samples.filter((item) => item.token === 'control' && valid(item));
    const controlExpired = samples.filter(
      (item) => item.token === 'control' && item.exp_in_s < -EXPIRED_AFTER_S,
    );
    const delta = (after, before, outcome) => (after[outcome] ?? 0) - (before[outcome] ?? 0);
    const dsFailures = delta(atRestart.dataService, beforeStop.dataService, 'failure');
    const maFailures = delta(atRestart.management, beforeStop.management, 'failure');

    criteria.push(
      {
        id: 'K-1',
        kriteria: 'Token konsumen sah diterima gateway dan Data Service selama Keycloak mati',
        lulus: outageData.length > 0 && outageData.every((item) => item.status === 200),
        bukti: {
          sampel: outageData.length,
          status: summarize((item) => outageData.includes(item)),
        },
      },
      {
        id: 'K-2',
        kriteria: `Ada sampel sah setelah set kunci basi (t ≥ ${JWKS_MAX_AGE_S} s) dan Data Service mencatat pembaruan gagal`,
        lulus:
          staleWindow.length > 0 &&
          staleWindow.every((item) => item.status === 200) &&
          dsFailures >= 1,
        bukti: {
          sampel_setelah_basi: staleWindow.length,
          jwks_refresh_failure_data_service: dsFailures,
        },
      },
      {
        id: 'K-3',
        kriteria:
          'Token admin sah diterima Management API selama Keycloak mati, termasuk saat set kunci basi',
        lulus:
          outageAdmin.length > 0 &&
          outageAdmin.every((item) => item.status === 200) &&
          outageAdmin.some((item) => item.t_s >= JWKS_MAX_AGE_S) &&
          maFailures >= 1,
        bukti: {
          sampel: outageAdmin.length,
          status: summarize((item) => outageAdmin.includes(item)),
          jwks_refresh_failure_management: maFailures,
        },
      },
      {
        id: 'K-4',
        kriteria: `Token kontrol (umur ${lifetimes.control_s} s) tetap ditolak Data Service setelah kedaluwarsa`,
        lulus:
          controlExpired.length > 0 &&
          controlExpired.every((item) => item.status === 401 && item.code === 'INVALID_TOKEN') &&
          controlValid.every((item) => item.status !== 401),
        bukti: {
          sebelum_kedaluwarsa: summarize((item) => controlValid.includes(item)),
          setelah_kedaluwarsa: summarize((item) => controlExpired.includes(item)),
        },
      },
      {
        id: 'K-5',
        kriteria:
          'Setelah Keycloak hidup, kedua layanan memperbarui set kunci dan token baru diterima',
        lulus: recovered && freshGateway.status === 200,
        bukti: {
          jwks_refresh_success_data_service: delta(
            final.dataService,
            atRestart.dataService,
            'success',
          ),
          jwks_refresh_success_management: delta(final.management, atRestart.management, 'success'),
          token_baru_lewat_gateway: freshGateway.status,
        },
      },
    );

    const report = {
      started_at: new Date(stoppedAt * 1000).toISOString(),
      outage_s: outageS,
      token_lifetimes_s: lifetimes,
      jwks: { max_age_s: JWKS_MAX_AGE_S, cooldown_s: JWKS_COOLDOWN_S },
      token_requests_during_outage: { attempts: tokenAttempts, successes: tokenSuccesses },
      jwks_refresh_total: { baseline, before_stop: beforeStop, at_restart: atRestart, final },
      checkpoints,
      criteria,
      events,
      samples_by_phase: {
        outage: summarize((item) => item.phase === 'outage'),
        recovery: summarize((item) => item.phase === 'recovery'),
      },
      non_200_samples: samples.filter((item) => item.status !== 200),
    };
    writeFileSync(join(resultsDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(join(resultsDir, 'samples.json'), `${JSON.stringify(samples)}\n`);
    writeFileSync(join(resultsDir, 'report.md'), markdown(report));
    log(`Hasil: ${resultsDir}`);
  } finally {
    // Pembersihan tetap jalan bila uji gagal di tengah jalan.
    if (keycloakStopped) {
      await docker(['start', CONTAINER.keycloak]);
      log('Keycloak dijalankan lagi (pembersihan).');
    }
    await cleanup({
      grantId,
      outageClientInternalId,
      adminClientInternalId,
      adminLifespanChanged,
      adminLifespanOriginal,
    });
  }

  for (const item of criteria) log(`${item.lulus ? '✔' : '✖'} ${item.id} ${item.kriteria}`);
  if (criteria.length === 0 || criteria.some((item) => !item.lulus)) process.exit(1);
}

/** Pembersihan menunggu Keycloak menerbitkan token lagi (bisa ±30 detik setelah start). */
async function cleanup(state) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < RECOVERY_TIMEOUT_S * 1000) {
    try {
      if (state.adminLifespanChanged) {
        await setTokenLifespan(
          PORTAL_REALM,
          state.adminClientInternalId,
          state.adminLifespanOriginal,
        );
        state.adminLifespanChanged = false;
      }
      if (state.grantId) {
        const { token } = await clientToken(PORTAL_REALM, ADMIN_CLIENT, env.E2E_ADMIN_SECRET);
        const revoked = await http(
          `${MANAGEMENT}/grants/${state.grantId}/revoke`,
          jsonPost(token, { reason: 'Uji Keycloak mati T-1 selesai.' }),
        );
        if (revoked.status !== 200) throw new Error(`Cabut grant: HTTP ${revoked.status}`);
        log(`Grant ${state.grantId} dicabut.`);
        state.grantId = undefined;
      }
      if (state.outageClientInternalId) {
        await admin(CLIENTS_REALM, 'DELETE', `/clients/${state.outageClientInternalId}`);
        log('Client uji dihapus.');
        state.outageClientInternalId = undefined;
      }
      return;
    } catch (error) {
      lastError = error;
      await sleep(3_000);
    }
  }
  console.error(`✖ Pembersihan belum selesai: ${lastError?.message}. Periksa realm dan grant.`);
  process.exitCode = 1;
}

function markdown(report) {
  const lines = [
    '# Uji ulang PoC-7: Keycloak mati dengan Data Service di jalur (T-1)',
    '',
    `- Mulai: ${report.started_at}; Keycloak mati ${report.outage_s} detik`,
    `- Umur token: ${JSON.stringify(report.token_lifetimes_s)}`,
    `- Permintaan token selama mati: ${report.token_requests_during_outage.attempts} percobaan, ${report.token_requests_during_outage.successes} berhasil`,
    '',
    '| ID | Kriteria | Hasil | Bukti |',
    '| --- | --- | --- | --- |',
    ...report.criteria.map(
      (item) =>
        `| ${item.id} | ${item.kriteria} | ${item.lulus ? 'Lulus' : 'Gagal'} | \`${JSON.stringify(item.bukti)}\` |`,
    ),
    '',
    '## Peristiwa',
    '',
    ...report.events.map((item) => `- ${item.at} (t=${item.t_s ?? '-'} s) ${item.event}`),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

await main();
