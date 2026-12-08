/* global __ENV, __VU */
// Generator beban PoC ADR-001 (k6, SDD §4 alat uji beban). Dijalankan scripts/poc-gateway.mjs di
// container grafana/k6 pada jaringan stack apihub-poc; semua parameter lewat environment.
//
// setup() menerbitkan satu token awal per client. Setiap VU lalu memperbarui tokennya sendiri
// tiap TOKEN_REFRESH_S detik, meniru aplikasi konsumen. Token yang sisa umurnya kurang dari 30
// detik dicoba diperbarui tiap 5 detik. Bila Keycloak tidak terjangkau (PoC-7), token terakhir
// tetap dipakai sampai kedaluwarsa. Setiap respons dicatat menurut status, kesegaran token saat
// request dikirim (PoC-7), dan `kid` token (PoC-1), lalu diringkas handleSummary ke SUMMARY_PATH.
import encoding from 'k6/encoding';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const RATE = Number(__ENV.RATE || 50);
const DURATION = __ENV.DURATION || '60s';
const TARGET = __ENV.TARGET;
const TOKEN_URL = __ENV.TOKEN_URL;
const CLIENTS = (__ENV.CLIENTS || '').split(',').filter((client) => client.length > 0);
const CLIENT_SECRET = __ENV.CLIENT_SECRET;
const REFRESH_MS = Number(__ENV.TOKEN_REFRESH_S || 30) * 1000;
const OLD_KID = __ENV.OLD_KID || '';
// Toleransi waktu gateway (iat_slack openid-connect): token dalam jendela ini tidak dinilai.
const LEEWAY_S = Number(__ENV.LEEWAY_S || 30);
const SUMMARY_PATH = __ENV.SUMMARY_PATH || '/results/summary.json';
// Token yang sisa umurnya kurang dari EXPIRY_MARGIN_MS dicoba diperbarui tiap RETRY_MS, tidak
// menunggu jadwal TOKEN_REFRESH_S.
const EXPIRY_MARGIN_MS = 30_000;
const RETRY_MS = 5_000;
const LOG_LIMIT = 5;

if (!TARGET || !TOKEN_URL || CLIENTS.length === 0 || !CLIENT_SECRET) {
  throw new Error('TARGET, TOKEN_URL, CLIENTS, dan CLIENT_SECRET wajib diisi.');
}

export const options = {
  scenarios: {
    load: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: Number(__ENV.VUS || 20),
      maxVUs: Number(__ENV.MAX_VUS || 200),
      gracefulStop: '15s',
    },
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  // Ambang yang selalu lulus hanya agar sub-metrik request data muncul di ringkasan.
  thresholds: { 'http_req_duration{name:data}': ['max>=0'] },
};

const status = {
  ok: new Counter('poc_ok'),
  unauthorized: new Counter('poc_401'),
  forbidden: new Counter('poc_403'),
  limited: new Counter('poc_429'),
  server: new Counter('poc_5xx'),
  other: new Counter('poc_other'),
};
const freshness = {
  freshOk: new Counter('poc_fresh_ok'),
  freshFail: new Counter('poc_fresh_fail'),
  expiredOk: new Counter('poc_expired_ok'),
  expiredFail: new Counter('poc_expired_fail'),
  grace: new Counter('poc_grace'),
};
const kidOk = { old: new Counter('poc_old_kid_ok'), new: new Counter('poc_new_kid_ok') };
const tokenOk = new Counter('poc_token_ok');
const tokenFail = new Counter('poc_token_fail');

// State per VU. Jadwal pembaruan pertama diacak agar VU tidak meminta token serentak.
let token = null;
let lastAttempt = Date.now() - Math.random() * REFRESH_MS;
let logged = 0;

function decodePart(part) {
  return JSON.parse(encoding.b64decode(part, 'rawurl', 's'));
}

function fetchToken(clientId) {
  const res = http.post(
    TOKEN_URL,
    { grant_type: 'client_credentials', client_id: clientId, client_secret: CLIENT_SECRET },
    { tags: { name: 'token' }, timeout: '5s' },
  );
  const value = res.status === 200 ? res.json('access_token') : null;
  if (typeof value !== 'string') {
    tokenFail.add(1);
    return null;
  }
  const [header, payload] = value.split('.');
  tokenOk.add(1);
  return { value, kid: decodePart(header).kid, exp: decodePart(payload).exp, clientId };
}

function record(res, sentAt) {
  const code = res.status;
  if (code === 200) status.ok.add(1);
  else if (code === 401) status.unauthorized.add(1);
  else if (code === 403) status.forbidden.add(1);
  else if (code === 429) status.limited.add(1);
  else if (code >= 500) status.server.add(1);
  else status.other.add(1);

  const ok = code === 200;
  if (token.exp > sentAt + 2) {
    (ok ? freshness.freshOk : freshness.freshFail).add(1);
  } else if (token.exp + LEEWAY_S + 2 < sentAt) {
    (ok ? freshness.expiredOk : freshness.expiredFail).add(1);
  } else {
    freshness.grace.add(1);
  }
  if (ok && OLD_KID) (token.kid === OLD_KID ? kidOk.old : kidOk.new).add(1);

  if (!ok && logged < LOG_LIMIT) {
    logged += 1;
    console.warn(
      JSON.stringify({
        poc: 'respons-gagal',
        at: new Date().toISOString(),
        status: code,
        error: res.error || undefined,
        client: token.clientId,
        kid: token.kid,
        exp_in_s: Math.round(token.exp - sentAt),
        body: String(res.body || '').slice(0, 200),
      }),
    );
  }
}

/** Token awal per client: VU yang baru dipakai saat Keycloak mati (PoC-7) tetap punya token. */
export function setup() {
  const tokens = CLIENTS.map((clientId) => fetchToken(clientId));
  if (tokens.some((item) => item === null)) {
    throw new Error('Token awal gagal diterbitkan di setup().');
  }
  return { tokens };
}

export default function (data) {
  const clientIndex = (__VU - 1) % CLIENTS.length;
  const now = Date.now();
  if (token === null) {
    token = data.tokens[clientIndex];
    // k6 menambah VU di tengah uji saat latensi melonjak: token setup() VU baru bisa sudah
    // kedaluwarsa, jadi pembaruan pertamanya tidak menunggu jadwal acak.
    if (token.exp * 1000 - now < EXPIRY_MARGIN_MS) lastAttempt = 0;
  }
  const expiring = token.exp * 1000 - now < EXPIRY_MARGIN_MS;
  if (now - lastAttempt >= (expiring ? RETRY_MS : REFRESH_MS)) {
    lastAttempt = now;
    const fresh = fetchToken(CLIENTS[clientIndex]);
    if (fresh !== null) token = fresh;
  }
  const sentAt = Date.now() / 1000;
  const res = http.get(TARGET, {
    headers: { Authorization: `Bearer ${token.value}` },
    tags: { name: 'data' },
    timeout: '10s',
  });
  record(res, sentAt);
}

export function handleSummary(data) {
  const count = (name) => {
    const metric = data.metrics[name];
    return metric && metric.values ? metric.values.count || 0 : 0;
  };
  const durations = data.metrics['http_req_duration{name:data}'];
  const summary = {
    rate: RATE,
    duration: DURATION,
    clients: CLIENTS,
    test_run_duration_ms: data.state ? data.state.testRunDurationMs : null,
    dropped_iterations: count('dropped_iterations'),
    status: {
      ok: count('poc_ok'),
      401: count('poc_401'),
      403: count('poc_403'),
      429: count('poc_429'),
      '5xx': count('poc_5xx'),
      other: count('poc_other'),
    },
    freshness: {
      fresh_ok: count('poc_fresh_ok'),
      fresh_fail: count('poc_fresh_fail'),
      expired_ok: count('poc_expired_ok'),
      expired_fail: count('poc_expired_fail'),
      grace: count('poc_grace'),
    },
    kid: { old_ok: count('poc_old_kid_ok'), new_ok: count('poc_new_kid_ok') },
    token: {
      ok: count('poc_token_ok'),
      fail: count('poc_token_fail'),
    },
    client_latency_ms: durations ? durations.values : null,
  };
  return {
    [SUMMARY_PATH]: JSON.stringify(summary, null, 2),
    stdout: `${JSON.stringify({ poc: 'ringkasan', ...summary })}\n`,
  };
}
