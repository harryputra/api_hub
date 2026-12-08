import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PolicyRedis, PrismaClient } from '@apihub/db';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { AppModule } from '../src/app.module.js';
import { TokenVerifier } from '../src/auth/token-verifier.js';
import type { ManagementConfig } from '../src/config.js';
import { configureHttp } from '../src/http/configure.js';
import { createManagementMetrics, type ManagementMetrics } from '../src/metrics.js';
import type { ManagementRuntime } from '../src/runtime.js';

export const ISSUER = 'http://keycloak.test/realms/apihub-portal';
export const AUDIENCE = 'api-hub-management';
export const KEY_ID = 'portal-test-key';

export interface SignOptions {
  readonly lifetimeSeconds?: number;
  readonly issuedAt?: number;
  readonly omit?: readonly string[];
  readonly keyId?: string;
}

export interface TestKeys {
  readonly jwk: JWK;
  readonly getKey: JWTVerifyGetKey;
  sign(claims?: JWTPayload, options?: SignOptions): Promise<string>;
}

/** Kunci RS256 lokal pengganti JWKS realm `apihub-portal`. */
export async function createTestKeys(): Promise<TestKeys> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: KEY_ID, alg: 'RS256', use: 'sig' };
  return {
    jwk,
    getKey: createLocalJWKSet({ keys: [jwk] }),
    async sign(claims = {}, options = {}) {
      const issuedAt = options.issuedAt ?? Math.floor(Date.now() / 1000);
      const payload: JWTPayload = {
        iss: ISSUER,
        aud: [AUDIENCE, 'account'],
        azp: 'apihub-admin-cli',
        typ: 'Bearer',
        iat: issuedAt,
        exp: issuedAt + (options.lifetimeSeconds ?? 300),
        ...claims,
      };
      for (const claim of options.omit ?? []) delete payload[claim];
      return new SignJWT(payload)
        .setProtectedHeader({ alg: 'RS256', kid: options.keyId ?? KEY_ID, typ: 'JWT' })
        .sign(privateKey);
    },
  };
}

export function testConfig(overrides: Partial<ManagementConfig> = {}): ManagementConfig {
  return {
    PORT: 0,
    HOST: '127.0.0.1',
    METRICS_PORT: 0,
    METRICS_HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgresql://apihub_mgmt@127.0.0.1:5432/apihub',
    DATABASE_POOL_MAX: 5,
    REDIS_URL: 'redis://127.0.0.1:6379',
    TOKEN_ISSUER: ISSUER,
    TOKEN_AUDIENCE: AUDIENCE,
    JWKS_URL: 'http://keycloak.test/realms/apihub-portal/protocol/openid-connect/certs',
    POLICY_DEFAULT_PER_MINUTE: 120,
    POLICY_DEFAULT_PER_DAY: 50_000,
    PROBLEM_TYPE_BASE_URL: 'https://api.test/problems',
    RATE_LIMIT_PER_MINUTE: 300,
    HEARTBEAT_INTERVAL_MS: 3_600_000,
    ...overrides,
  };
}

/** Runtime uji: koneksi milik uji, jadi `close` tidak menutupnya kecuali diminta. */
export function testRuntime(
  prisma: PrismaClient,
  redis: PolicyRedis,
  keys: JWTVerifyGetKey,
  close: () => Promise<void> = () => Promise.resolve(),
): ManagementRuntime {
  return {
    prisma,
    redis,
    tokenVerifier: new TokenVerifier(
      { issuer: ISSUER, audience: AUDIENCE, jwksUrl: 'http://unused.test/certs' },
      keys,
    ),
    close,
  };
}

export interface TestApp {
  readonly app: NestExpressApplication;
  readonly metrics: ManagementMetrics;
}

export async function createTestApp(
  config: ManagementConfig,
  runtime: ManagementRuntime,
): Promise<TestApp> {
  const metrics = createManagementMetrics();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register({ config, version: 'test', metrics, runtime })],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  configureHttp(app, metrics, config.PROBLEM_TYPE_BASE_URL);
  await app.init();
  return { app, metrics };
}

/** URL Redis uji dengan indeks basis data sendiri agar paket lain yang berjalan paralel tidak bentrok. */
export function redisUrlWithDatabase(url: string, index: number): string {
  const parsed = new URL(url);
  parsed.pathname = `/${index}`;
  return parsed.toString();
}

/** Jumlah semua deret metrik yang labelnya cocok (label lain dijumlahkan). */
export async function counterValue(
  metrics: ManagementMetrics,
  name: string,
  labels: Record<string, string> = {},
): Promise<number> {
  const metric = metrics.registry.getSingleMetric(name);
  if (!metric) return 0;
  const { values } = await metric.get();
  return values
    .filter((value) =>
      Object.entries(labels).every(([key, expected]) => String(value.labels[key]) === expected),
    )
    .reduce((total, value) => total + value.value, 0);
}

export interface JwksServer {
  readonly url: string;
  requestCount(): number;
  close(): Promise<void>;
}

/** Server JWKS HTTP lokal untuk menguji pengambilan kunci jarak jauh oleh `TokenVerifier`. */
export async function startJwksServer(jwk: JWK): Promise<JwksServer> {
  let requests = 0;
  const server: Server = createServer((_req: IncomingMessage, res: ServerResponse) => {
    requests += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/certs`,
    requestCount: () => requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
