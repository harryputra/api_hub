import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { JwksKeySource } from '@apihub/jwks';
import type { ClientPolicy, GrantPolicy } from '@apihub/policy';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import type { ResilienceSettings } from '../src/adapters/resilient-source.js';
import { AppModule } from '../src/app.module.js';
import type { DataServiceConfig } from '../src/config.js';
import type { DataServiceDependencies } from '../src/dependencies.js';
import type { SecurityEvent, SecurityEventSink } from '../src/guard/record-guard.js';
import type { ReadinessProbe } from '../src/health/readiness.js';
import { configureHttp } from '../src/http/configure.js';
import { createDataServiceMetrics, type DataServiceMetrics } from '../src/metrics.js';
import type { PilotSources } from '../src/pilot/pilot-sources.js';
import type { PolicyGlobalState, PolicyStore } from '../src/policy/policy-resolver.js';
import type { QuotaCounter, QuotaCounts } from '../src/quota/rate-limiter.js';

export const ISSUER = 'http://gateway.test/realms/apihub-clients';
export const AUDIENCE = 'api-hub-data';
export const CLIENT_ID = 'dashboard-kinerja-dosen-production';
export const APPLICATION_ID = '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d01';
export const GRANT_ID = '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d02';
export const SCOPE = 'publication.records.read';

export function grantPolicy(overrides: Partial<GrantPolicy> = {}): GrantPolicy {
  return {
    grant_id: GRANT_ID,
    product: 'publication-records',
    status: 'active',
    valid_from: '2026-01-01T00:00:00Z',
    valid_until: '2099-12-31T00:00:00Z',
    scopes: [SCOPE],
    policy_version: '1',
    resources: {
      publications: {
        fields: ['organization_ids', 'publication_id', 'publication_year', 'title', 'updated_at'],
        constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
      },
    },
    ...overrides,
  };
}

export function clientPolicy(overrides: Partial<ClientPolicy> = {}): ClientPolicy {
  return {
    schema_version: 1,
    client_id: CLIENT_ID,
    application_id: APPLICATION_ID,
    environment: 'production',
    client_status: 'active',
    generation: 1,
    compiled_at: '2026-12-01T00:00:00Z',
    limits: { per_minute: 60, per_day: 10_000 },
    grants: [grantPolicy()],
    ...overrides,
  };
}

export class MemoryPolicyStore implements PolicyStore {
  meta: Record<string, string> | null = { refreshed_at: new Date().toISOString(), writer: 'test' };
  readonly denylist = new Set<string>();
  readonly snapshots = new Map<string, string>();
  failing = false;
  snapshotReads = 0;
  globalReads = 0;

  setPolicy(policy: ClientPolicy): void {
    this.snapshots.set(policy.client_id, JSON.stringify(policy));
  }

  readGlobal(): Promise<PolicyGlobalState> {
    this.globalReads += 1;
    if (this.failing) return Promise.reject(new Error('redis down'));
    return Promise.resolve({ meta: this.meta, denylist: new Set(this.denylist) });
  }

  readSnapshot(clientId: string): Promise<string | null> {
    this.snapshotReads += 1;
    if (this.failing) return Promise.reject(new Error('redis down'));
    return Promise.resolve(this.snapshots.get(clientId) ?? null);
  }
}

export class MemoryQuotaCounter implements QuotaCounter {
  readonly counts = new Map<string, number>();
  failing = false;

  increment(clientId: string, minuteEpoch: number, day: string): Promise<QuotaCounts> {
    if (this.failing) return Promise.reject(new Error('redis down'));
    const minuteKey = `${clientId}:m:${minuteEpoch}`;
    const dayKey = `${clientId}:d:${day}`;
    this.counts.set(minuteKey, (this.counts.get(minuteKey) ?? 0) + 1);
    this.counts.set(dayKey, (this.counts.get(dayKey) ?? 0) + 1);
    return Promise.resolve({
      minute: this.counts.get(minuteKey) ?? 0,
      day: this.counts.get(dayKey) ?? 0,
    });
  }
}

export class MemorySecurityEvents implements SecurityEventSink {
  readonly events: SecurityEvent[] = [];
  emit(event: SecurityEvent): void {
    this.events.push(event);
  }
}

export interface TestKeys {
  readonly source: JwksKeySource;
  sign(
    claims?: JWTPayload,
    options?: { lifetimeSeconds?: number; issuedAt?: number; omit?: string[] },
  ): Promise<string>;
}

export async function createTestKeys(): Promise<TestKeys> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const source: JwksKeySource = {
    getKey: createLocalJWKSet({ keys: [jwk] }),
    isLoaded: () => true,
    refresh: () => Promise.resolve(),
  };
  return {
    source,
    async sign(claims = {}, options = {}) {
      const issuedAt = options.issuedAt ?? Math.floor(Date.now() / 1000);
      const payload: JWTPayload = {
        iss: ISSUER,
        aud: [AUDIENCE, 'account'],
        azp: CLIENT_ID,
        typ: 'Bearer',
        scope: `profile ${SCOPE}`,
        iat: issuedAt,
        exp: issuedAt + (options.lifetimeSeconds ?? 300),
        ...claims,
      };
      for (const claim of options.omit ?? []) delete payload[claim];
      return new SignJWT(payload)
        .setProtectedHeader({ alg: 'RS256', kid: 'test-key', typ: 'JWT' })
        .sign(privateKey);
    },
  };
}

export interface SourceRecordInput {
  readonly id: string;
  readonly units: readonly string[];
  readonly year?: number;
  readonly extra?: Record<string, unknown>;
}

export function sourceRecord(input: SourceRecordInput): Record<string, unknown> {
  return {
    id: input.id,
    title: 'Publikasi uji sintetis',
    type: 'JOURNAL',
    year: input.year ?? 2025,
    venue: 'Jurnal Teknik Mesin Terapan',
    doi: null,
    url: null,
    indexing: ['SINTA-2'],
    authors: [
      { name: 'Dosen Sintetis', lecturer_id: 'SYN-L0001' },
      { name: 'A. Mitra', lecturer_id: null },
    ],
    units: input.units,
    updated_at: '2026-11-30T08:15:00Z',
    ...input.extra,
  };
}

export type SourceHandler = (url: URL, res: ServerResponse) => void;

export interface StubSource {
  readonly url: string;
  readonly requests: URL[];
  handler: SourceHandler;
  close(): Promise<void>;
}

/** Sumber tiruan dengan halaman berurut ID dan filter `units`, `after`, `limit`. */
export function pagedHandler(records: readonly Record<string, unknown>[]): SourceHandler {
  return (url, res) => {
    const units = url.searchParams.get('units')?.split(',');
    const after = url.searchParams.get('after');
    const limit = Number(url.searchParams.get('limit') ?? '50');
    const matching = records.filter(
      (record) =>
        (!units || (record['units'] as string[]).some((unit) => units.includes(unit))) &&
        (!after || String(record['id']) > after),
    );
    const items = matching.slice(0, limit);
    const nextAfter = matching.length > limit ? String(items[items.length - 1]?.['id']) : null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ items, next_after: nextAfter, as_of: '2026-12-07T03:00:00Z' }));
  };
}

export async function startStubSource(handler: SourceHandler): Promise<StubSource> {
  const requests: URL[] = [];
  const stub = { handler } as { handler: SourceHandler };
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://stub.local');
    requests.push(url);
    stub.handler(url, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return Object.assign(stub, {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}

export function testConfig(
  sourceUrl: string,
  overrides: Partial<DataServiceConfig> = {},
): DataServiceConfig {
  return {
    PORT: 0,
    HOST: '127.0.0.1',
    METRICS_PORT: 0,
    METRICS_HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    SERVICE_ENVIRONMENT: 'production',
    REDIS_URL: 'redis://127.0.0.1:6379',
    TOKEN_ISSUER: ISSUER,
    TOKEN_AUDIENCE: AUDIENCE,
    JWKS_URL: 'http://keycloak.test/certs',
    PUBLICATION_SOURCE_URL: sourceUrl,
    PSEUDONYM_KEY_PUBLICATION: 'uji-kunci-pseudonim-publication-0123456789',
    PSEUDONYM_KEY_EMPLOYEE: 'uji-kunci-pseudonim-employee-0123456789abcd',
    CURSOR_HMAC_KEY: 'uji-kunci-kursor-0123456789abcdefghijklmnop',
    PROBLEM_TYPE_BASE_URL: 'https://api.test/problems',
    ...overrides,
  };
}

export interface TestApp {
  readonly app: NestExpressApplication;
  readonly metrics: DataServiceMetrics;
  invalidate(target: string): void;
}

export async function createTestApp(options: {
  readonly config: DataServiceConfig;
  readonly keys: JwksKeySource;
  readonly store: PolicyStore;
  readonly quota: QuotaCounter;
  readonly events: SecurityEventSink;
  readonly readiness?: readonly ReadinessProbe[];
  readonly resilience?: ResilienceSettings;
  readonly pilot?: PilotSources;
}): Promise<TestApp> {
  const handlers: ((target: string) => void)[] = [];
  const dependencies: DataServiceDependencies = {
    tokenKeys: options.keys,
    policyStore: options.store,
    quotaCounter: options.quota,
    securityEvents: options.events,
    readiness: options.readiness ?? [],
    onInvalidation: (handler) => handlers.push(handler),
    close: () => Promise.resolve(),
  };
  const metrics = createDataServiceMetrics();
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppModule.register({
        config: options.config,
        version: 'test',
        metrics,
        dependencies,
        ...(options.resilience ? { resilience: options.resilience } : {}),
        ...(options.pilot ? { pilot: options.pilot } : {}),
      }),
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureHttp(app, metrics, options.config.PROBLEM_TYPE_BASE_URL);
  await app.init();
  return { app, metrics, invalidate: (target) => handlers.forEach((handler) => handler(target)) };
}
