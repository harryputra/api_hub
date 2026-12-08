#!/usr/bin/env node
// Membangkitkan infra/apisix/apisix.yaml dari katalog API di @apihub/contracts (SDD §5.4, ADR-001).
// Satu rute per endpoint data; scope rute diambil dari katalog sehingga gateway dan Data Service
// memakai sumber yang sama. Nilai per mode (issuer, upstream, URL tipe galat) memakai substitusi
// environment APISIX `${{VAR}}`, bukan berkas terpisah per mode.
//
// Pemakaian:
//   node scripts/gen-apisix.mjs          tulis ulang infra/apisix/apisix.yaml
//   node scripts/gen-apisix.mjs --check  keluar 1 bila berkas berbeda dari hasil pembangkitan (CI)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const contractsEntry = `${root}packages/contracts/dist/index.js`;
const outputPath = `${root}infra/apisix/apisix.yaml`;

const GATEWAY_CODES = ['INVALID_TOKEN', 'INSUFFICIENT_SCOPE', 'RATE_LIMITED', 'NOT_FOUND'];
// Batas laju gateway per alamat IP per detik (limit-req), berbeda dengan kuota per client per
// menit di Data Service yang dijelaskan detail katalog; buildProblem mengizinkan detail lain.
const GATEWAY_DETAIL = {
  RATE_LIMITED: 'Batas laju gateway untuk alamat ini terlampaui; coba lagi sesaat lagi.',
};
// Galat 5xx buatan gateway sendiri (Data Service tidak terjangkau, timeout, galat internal),
// bukan respons upstream: dijadikan Problem Details oleh plugin lokal apihub-problem.
const GATEWAY_5XX = {
  500: { code: 'INTERNAL_ERROR', detail: 'Terjadi galat internal di gateway.' },
  502: { code: 'UPSTREAM_ERROR', detail: 'Layanan data tidak dapat dijangkau gateway.' },
  503: {
    code: 'UPSTREAM_UNAVAILABLE',
    detail: 'Layanan data sedang tidak tersedia; coba lagi sesaat lagi.',
    retryAfter: 5,
  },
  504: {
    code: 'UPSTREAM_TIMEOUT',
    detail: 'Layanan data tidak merespons dalam batas waktu gateway.',
  },
};
const REQUEST_ID_PATTERN = '^[A-Za-z0-9._-]{8,128}$';

function fail(message) {
  console.error(`gen-apisix: ${message}`);
  process.exit(1);
}

async function loadContracts() {
  if (!existsSync(contractsEntry)) {
    fail('packages/contracts/dist/index.js belum ada. Jalankan dulu: corepack pnpm build:packages');
  }
  return import(pathToFileURL(contractsEntry).href);
}

/** `{id}` pada jalur katalog menjadi parameter radixtree APISIX `:id`. */
function toApisixUri(path) {
  return path.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, ':$1');
}

function luaString(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/**
 * Lua untuk plugin exit-transformer: mengubah penolakan yang dibuat APISIX sendiri menjadi
 * Problem Details RFC 9457 dengan `code` dan `request_id` (SDD §5.4). Penolakan audience oleh
 * openid-connect (403) dipetakan ke 401 INVALID_TOKEN sesuai katalog.
 */
function problemTransformerLua(catalog) {
  const entries = GATEWAY_CODES.map((code) => {
    const definition = catalog[code];
    return [
      `    ${code} = {`,
      `      status = ${definition.status},`,
      `      slug = ${luaString(definition.slug)},`,
      `      title = ${luaString(definition.title)},`,
      `      detail = ${luaString(GATEWAY_DETAIL[code] ?? definition.detail)},`,
      '    },',
    ].join('\n');
  });
  return `return (function(code, body, header)
  if type(code) ~= "number" or code < 400 then
    return code, body, header
  end
  local core = require("apisix.core")
  local problems = {
${entries.join('\n')}
  }
  local selected
  if code == 401 then
    selected = "INVALID_TOKEN"
  elseif code == 403 then
    local text = type(body) == "table" and (core.json.encode(body) or "") or tostring(body or "")
    if string.find(string.lower(text), "audience", 1, true) then
      selected = "INVALID_TOKEN"
    else
      selected = "INSUFFICIENT_SCOPE"
    end
  elseif code == 429 then
    selected = "RATE_LIMITED"
  elseif code == 404 then
    selected = "NOT_FOUND"
  end
  if not selected then
    return code, body, header
  end
  local problem = problems[selected]
  local base = string.gsub("\${{PROBLEM_TYPE_BASE_URL}}", "/+$", "")
  local ctx = ngx.ctx.api_ctx
  local request_id = ctx and core.request.header(ctx, "X-Request-ID") or ""
  if type(request_id) ~= "string" then
    request_id = ""
  end
  header = header or {}
  header["Content-Type"] = "application/problem+json"
  header["Cache-Control"] = "no-store"
  if selected == "INVALID_TOKEN" then
    -- Nilai tetap menggantikan header openid-connect: error_description-nya memuat teks pustaka
    -- dan kid dari token yang dikirim penyerang. Tanpa kredensial Bearer, error tidak disebut
    -- (RFC 6750 §3.1).
    local authorization = ctx and core.request.header(ctx, "Authorization")
    local bearer = type(authorization) == "string"
      and string.lower(string.sub(authorization, 1, 7)) == "bearer "
    if code == 401 and not bearer then
      header["WWW-Authenticate"] = 'Bearer realm="apihub-clients"'
    else
      header["WWW-Authenticate"] = 'Bearer realm="apihub-clients", error="invalid_token"'
    end
  elseif selected == "INSUFFICIENT_SCOPE" then
    header["WWW-Authenticate"] = 'Bearer realm="apihub-clients", error="insufficient_scope"'
  elseif selected == "RATE_LIMITED" then
    header["Retry-After"] = "1"
  end
  return problem.status, {
    type = base .. "/" .. problem.slug,
    title = problem.title,
    status = problem.status,
    detail = problem.detail,
    code = selected,
    request_id = request_id,
  }, header
end)(...)
`;
}

/** Membuang X-Request-ID klien yang tidak sah agar request-id membuat yang baru (pola sama dengan Data Service). */
const REQUEST_ID_SANITIZER_LUA = `return function(conf, ctx)
  local core = require("apisix.core")
  local value = core.request.header(ctx, "X-Request-ID")
  if value == nil then
    return
  end
  if type(value) ~= "string" or not ngx.re.find(value, [[${REQUEST_ID_PATTERN}]], "jo") then
    core.request.set_header(ctx, "X-Request-ID", nil)
  end
end
`;

function gatewayProblemConf(catalog) {
  const problems = {};
  for (const [status, mapping] of Object.entries(GATEWAY_5XX)) {
    const definition = catalog[mapping.code];
    if (!definition) fail(`kode galat ${mapping.code} tidak ada di ERROR_CATALOG.`);
    if (definition.status !== Number(status)) {
      fail(
        `${mapping.code} berstatus ${definition.status} di katalog, gateway memakainya untuk ${status}.`,
      );
    }
    problems[status] = {
      code: mapping.code,
      slug: definition.slug,
      title: definition.title,
      detail: mapping.detail,
      ...(mapping.retryAfter ? { retry_after: mapping.retryAfter } : {}),
    };
  }
  return { type_base: '${{PROBLEM_TYPE_BASE_URL}}', problems };
}

function limitReq(rateVar, rateDefault, burstVar, burstDefault) {
  return {
    rate: `\${{${rateVar}:=${rateDefault}}}`,
    burst: `\${{${burstVar}:=${burstDefault}}}`,
    key_type: 'var',
    key: 'remote_addr',
    rejected_code: 429,
    nodelay: true,
    policy: 'local',
  };
}

function buildConfig(contracts) {
  const { DATA_ENDPOINTS, ERROR_CATALOG, allScopeCodes } = contracts;
  if (!DATA_ENDPOINTS || !ERROR_CATALOG || typeof allScopeCodes !== 'function') {
    fail(
      'ekspor DATA_ENDPOINTS, ERROR_CATALOG, atau allScopeCodes tidak ditemukan di @apihub/contracts.',
    );
  }
  for (const code of GATEWAY_CODES) {
    if (!ERROR_CATALOG[code]) fail(`kode galat ${code} tidak ada di ERROR_CATALOG.`);
  }
  const knownScopes = new Set(allScopeCodes());
  const endpoints = Object.values(DATA_ENDPOINTS).sort((a, b) =>
    a.operationId.localeCompare(b.operationId),
  );
  if (endpoints.length === 0) fail('DATA_ENDPOINTS kosong.');

  const dataRoutes = endpoints.map((endpoint) => {
    if (!Array.isArray(endpoint.requiredScopes) || endpoint.requiredScopes.length === 0) {
      fail(`endpoint ${endpoint.operationId} tidak memiliki requiredScopes.`);
    }
    for (const scope of endpoint.requiredScopes) {
      if (!knownScopes.has(scope))
        fail(`scope ${scope} pada ${endpoint.operationId} tidak terdaftar di PRODUCTS.`);
    }
    return {
      id: `data-${endpoint.operationId}`,
      name: endpoint.operationId,
      desc: `${endpoint.method} ${endpoint.path} (${endpoint.product} ${endpoint.version})`,
      uri: toApisixUri(endpoint.path),
      methods: [endpoint.method],
      upstream_id: 'data-service',
      plugins: {
        'openid-connect': {
          client_id: 'api-hub-data',
          client_secret: '$ENV://APISIX_OIDC_CLIENT_SECRET',
          discovery:
            'http://${{APIHUB_KEYCLOAK_UPSTREAM}}/realms/apihub-clients/.well-known/openid-configuration',
          realm: 'apihub-clients',
          bearer_only: true,
          use_jwks: true,
          token_signing_alg_values_expected: 'RS256',
          iat_slack: 30,
          timeout: 3,
          set_access_token_header: false,
          set_id_token_header: false,
          set_userinfo_header: false,
          claim_validator: {
            issuer: { valid_issuers: ['${{APIHUB_PUBLIC_URL}}/realms/apihub-clients'] },
            audience: { required: true, match_with_client_id: true },
          },
          required_scopes: [...endpoint.requiredScopes],
        },
        'limit-req': limitReq('APISIX_DATA_RATE', 50, 'APISIX_DATA_BURST', 100),
      },
    };
  });

  return {
    upstreams: [
      {
        id: 'data-service',
        name: 'data-service',
        type: 'roundrobin',
        scheme: 'http',
        pass_host: 'pass',
        nodes: { '${{APIHUB_DATA_SERVICE_UPSTREAM}}': 1 },
        timeout: { connect: 2, send: 8, read: 8 },
        checks: {
          active: {
            type: 'http',
            http_path: '/api/health',
            timeout: 2,
            healthy: { interval: 5, successes: 2 },
            unhealthy: { interval: 2, http_failures: 3, tcp_failures: 2, timeouts: 3 },
          },
        },
      },
      {
        id: 'keycloak',
        name: 'keycloak',
        type: 'roundrobin',
        scheme: 'http',
        pass_host: 'pass',
        nodes: { '${{APIHUB_KEYCLOAK_UPSTREAM}}': 1 },
        timeout: { connect: 2, send: 10, read: 10 },
      },
    ],
    global_rules: [
      {
        id: 'apihub-common',
        plugins: {
          'serverless-pre-function': {
            phase: 'rewrite',
            functions: [REQUEST_ID_SANITIZER_LUA],
            _meta: { priority: 12100 },
          },
          'request-id': {
            header_name: 'X-Request-ID',
            include_in_response: true,
            algorithm: 'uuid',
          },
          'exit-transformer': { functions: [problemTransformerLua(ERROR_CATALOG)] },
          'apihub-problem': gatewayProblemConf(ERROR_CATALOG),
          prometheus: { prefer_name: true },
        },
      },
    ],
    routes: [
      ...dataRoutes,
      {
        id: 'data-health',
        name: 'health',
        desc: 'GET /api/health tanpa token',
        uri: '/api/health',
        methods: ['GET'],
        upstream_id: 'data-service',
        plugins: { 'limit-req': limitReq('APISIX_HEALTH_RATE', 10, 'APISIX_HEALTH_BURST', 20) },
      },
      {
        id: 'keycloak-clients-token',
        name: 'keycloak-clients-token',
        desc: 'Token, JWKS, dan discovery realm apihub-clients',
        uris: [
          '/realms/apihub-clients/protocol/openid-connect/token',
          '/realms/apihub-clients/protocol/openid-connect/certs',
          '/realms/apihub-clients/.well-known/openid-configuration',
        ],
        methods: ['GET', 'POST'],
        upstream_id: 'keycloak',
        plugins: { 'limit-req': limitReq('APISIX_TOKEN_RATE', 5, 'APISIX_TOKEN_BURST', 20) },
      },
      {
        id: 'keycloak-portal',
        name: 'keycloak-portal',
        desc: 'Realm apihub-portal (login perangkat admin R0) dan aset tema Keycloak',
        uris: ['/realms/apihub-portal/*', '/resources/*'],
        methods: ['GET', 'POST'],
        status: '${{APIHUB_GATEWAY_PORTAL_ROUTES:=1}}',
        upstream_id: 'keycloak',
        plugins: { 'limit-req': limitReq('APISIX_PORTAL_RATE', 10, 'APISIX_PORTAL_BURST', 30) },
      },
    ],
  };
}

// --- Penulis YAML minimal (blok) agar tidak butuh dependensi ---

const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const ENV_ONLY = /^\$\{\{[A-Za-z_][A-Za-z0-9_]*(:=[^}]*)?\}\}$/;

// Kutip tunggal bila aman, seperti Prettier (singleQuote): berkas hasil lolos `prettier --check`.
// Karakter kontrol, kutip tunggal, dan backslash memakai kutip ganda JSON agar tetap valid YAML.
function quoted(text) {
  const safe = [...text].every(
    (char) => char !== "'" && char !== '\\' && char.charCodeAt(0) >= 0x20,
  );
  return safe ? `'${text}'` : JSON.stringify(text);
}

function key(name) {
  return PLAIN_KEY.test(name) ? name : quoted(name);
}

function scalar(value) {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  // `${{VAR}}` tanpa tanda kutip agar APISIX menyimpulkan tipenya (angka untuk rate, status).
  if (ENV_ONLY.test(value)) return value;
  return quoted(value);
}

function emit(value, indent) {
  const pad = ' '.repeat(indent);
  const lines = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (item !== null && typeof item === 'object') {
        const nested = emit(item, indent + 2);
        lines.push(`${pad}- ${nested[0].trimStart()}`, ...nested.slice(1));
      } else if (typeof item === 'string' && item.includes('\n')) {
        lines.push(`${pad}- |`, ...blockLines(item, indent + 2));
      } else {
        lines.push(`${pad}- ${scalar(item)}`);
      }
    }
    return lines;
  }
  for (const [name, item] of Object.entries(value)) {
    if (Array.isArray(item) && item.length === 0) {
      lines.push(`${pad}${key(name)}: []`);
    } else if (item !== null && typeof item === 'object') {
      lines.push(`${pad}${key(name)}:`, ...emit(item, indent + 2));
    } else if (typeof item === 'string' && item.includes('\n')) {
      lines.push(`${pad}${key(name)}: |`, ...blockLines(item, indent + 2));
    } else {
      lines.push(`${pad}${key(name)}: ${scalar(item)}`);
    }
  }
  return lines;
}

function blockLines(text, indent) {
  const pad = ' '.repeat(indent);
  return text
    .replace(/\n$/, '')
    .split('\n')
    .map((line) => (line.length === 0 ? '' : `${pad}${line}`));
}

function render(config) {
  const header = [
    '# DIBANGKITKAN OLEH scripts/gen-apisix.mjs DARI packages/contracts. JANGAN DIEDIT MANUAL.',
    '# Ubah katalog lalu jalankan: node scripts/gen-apisix.mjs (CI memeriksa drift dengan --check).',
    '# Placeholder environment diisi APISIX dari environment container (lihat infra/compose/compose.yaml).',
  ];
  return `${[...header, ...emit(config, 0)].join('\n')}\n#END\n`;
}

const contracts = await loadContracts();
const rendered = render(buildConfig(contracts));
const checkOnly = process.argv.includes('--check');

if (checkOnly) {
  const current = existsSync(outputPath)
    ? readFileSync(outputPath, 'utf8').replace(/\r\n/g, '\n')
    : '';
  if (current !== rendered) {
    console.error(
      'gen-apisix: infra/apisix/apisix.yaml berbeda dari hasil pembangkitan katalog (drift).',
    );
    console.error('Jalankan: node scripts/gen-apisix.mjs lalu commit hasilnya.');
    process.exit(1);
  }
  console.log('gen-apisix: infra/apisix/apisix.yaml sesuai katalog.');
} else {
  writeFileSync(outputPath, rendered);
  console.log(
    `gen-apisix: menulis infra/apisix/apisix.yaml (${Object.keys(contracts.DATA_ENDPOINTS).length} rute data).`,
  );
}
