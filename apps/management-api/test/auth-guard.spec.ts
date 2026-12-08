import { ApiProblem } from '@apihub/contracts';
import type { PrismaClient } from '@apihub/db';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { errors } from 'jose';
import { beforeEach, describe, expect, it } from 'vitest';
import { Authenticated, Public, RequireRoles } from '../src/auth/access-policy.decorator.js';
import { AuthGuard, type ApiRequest } from '../src/auth/auth.guard.js';
import {
  IdentityService,
  type IdentityResolution,
  type RequestMeta,
} from '../src/auth/identity.service.js';
import type { Principal, VerifiedClaims } from '../src/auth/principal.js';
import {
  TokenVerificationError,
  TokenVerifier,
  type TokenFailure,
} from '../src/auth/token-verifier.js';
import { createManagementMetrics, type ManagementMetrics } from '../src/metrics.js';
import { AUDIENCE, counterValue, ISSUER, testConfig } from './support.js';

@Authenticated()
class SampleController {
  @Public()
  health(): string {
    return 'ok';
  }

  list(): string {
    return 'ok';
  }

  @RequireRoles('platform_admin', 'operator')
  suspend(): string {
    return 'ok';
  }
}

class UndeclaredController {
  forgotten(): string {
    return 'ok';
  }
}

const CLAIMS: VerifiedClaims = {
  subject: 'kc-operator',
  authorizedParty: 'apihub-admin-cli',
  email: 'operator@demo.apihub.invalid',
  emailVerified: true,
  name: null,
};

function principal(roles: Principal['roles']): Principal {
  return {
    subject: CLAIMS.subject,
    userId: '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d10',
    email: 'operator@demo.apihub.invalid',
    roles,
    dataOwnerDomainIds: new Set(),
  };
}

/** Verifier uji: perilaku `verify` ditentukan per kasus, tanpa JWKS. */
class StubVerifier extends TokenVerifier {
  outcome: VerifiedClaims | Error = CLAIMS;
  readonly tokens: string[] = [];

  constructor() {
    super({ issuer: ISSUER, audience: AUDIENCE, jwksUrl: 'http://unused.test/certs' }, () =>
      Promise.reject(new Error('JWKS tidak dipakai verifier uji.')),
    );
  }

  override verify(token: string): Promise<VerifiedClaims> {
    this.tokens.push(token);
    return this.outcome instanceof Error
      ? Promise.reject(this.outcome)
      : Promise.resolve(this.outcome);
  }
}

/** Identitas uji: hasil resolusi ditentukan per kasus, tanpa basis data. */
class StubIdentity extends IdentityService {
  resolution: IdentityResolution = {
    status: 'active',
    principal: principal(new Set(['operator'])),
  };
  readonly calls: { claims: VerifiedClaims; meta: RequestMeta | undefined }[] = [];

  constructor() {
    super(null as unknown as PrismaClient);
  }

  override resolve(claims: VerifiedClaims, meta?: RequestMeta): Promise<IdentityResolution> {
    this.calls.push({ claims, meta });
    return Promise.resolve(this.resolution);
  }
}

interface Invocation {
  readonly context: ExecutionContext;
  readonly request: Partial<ApiRequest>;
  readonly headers: Record<string, string>;
}

function invocation(
  controller: new () => object,
  method: string,
  request: Partial<ApiRequest> = {},
): Invocation {
  const headers: Record<string, string> = {};
  const handler = (controller.prototype as Record<string, unknown>)[method];
  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
  };
  const context = {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ExecutionContext;
  return { context, request, headers };
}

function bearer(token = 'header.payload.signature'): Partial<ApiRequest> {
  return { headers: { authorization: `Bearer ${token}` } } as Partial<ApiRequest>;
}

async function rejection(promise: Promise<unknown>): Promise<ApiProblem> {
  const error = await promise.then(
    () => null,
    (failure: unknown) => failure,
  );
  if (!(error instanceof ApiProblem)) throw new Error(`Bukan ApiProblem: ${String(error)}`);
  return error;
}

describe('AuthGuard', () => {
  let verifier: StubVerifier;
  let identity: StubIdentity;
  let metrics: ManagementMetrics;
  let guard: AuthGuard;

  beforeEach(() => {
    verifier = new StubVerifier();
    identity = new StubIdentity();
    metrics = createManagementMetrics();
    guard = new AuthGuard(
      new Reflector(),
      verifier,
      identity,
      metrics,
      testConfig({ RATE_LIMIT_PER_MINUTE: 2 }),
    );
  });

  it('endpoint tanpa kebijakan ditolak 403 (tolak secara default)', async () => {
    const problem = await rejection(
      guard.canActivate(invocation(UndeclaredController, 'forgotten', bearer()).context),
    );
    expect(problem.code).toBe('FORBIDDEN');
    expect(verifier.tokens).toHaveLength(0);
  });

  it('endpoint publik lolos tanpa token dan tanpa verifikasi', async () => {
    await expect(guard.canActivate(invocation(SampleController, 'health').context)).resolves.toBe(
      true,
    );
    expect(verifier.tokens).toHaveLength(0);
  });

  it.each([
    ['tanpa header', { headers: {} }],
    ['skema Basic', { headers: { authorization: 'Basic YWRtaW46YWRtaW4=' } }],
    ['token melebihi 8 KB', bearer('a'.repeat(8_193))],
    ['karakter di luar token68', bearer('abc def')],
  ])('%s: 401 INVALID_TOKEN dengan WWW-Authenticate', async (_name, request) => {
    const problem = await rejection(
      guard.canActivate(
        invocation(SampleController, 'list', request as Partial<ApiRequest>).context,
      ),
    );
    expect(problem.code).toBe('INVALID_TOKEN');
    expect(problem.headers['WWW-Authenticate']).toBe('Bearer error="invalid_token"');
    expect(verifier.tokens).toHaveLength(0);
  });

  it('JWKS tak terjangkau: 503 UPSTREAM_UNAVAILABLE dengan Retry-After dan metrik', async () => {
    verifier.outcome = new TokenVerificationError('jwks_unavailable', {
      cause: new errors.JWKSTimeout(),
    });
    const problem = await rejection(
      guard.canActivate(invocation(SampleController, 'list', bearer()).context),
    );
    expect(problem.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(problem.headers['Retry-After']).toBe('5');
    expect(await counterValue(metrics, 'apihub_jwks_refresh_total', { outcome: 'failure' })).toBe(
      1,
    );
    expect(identity.calls).toHaveLength(0);
  });

  it.each<[TokenFailure, number]>([
    ['no_matching_key', 1],
    ['invalid', 0],
  ])('kegagalan %s: 401 INVALID_TOKEN', async (failure, counted) => {
    verifier.outcome = new TokenVerificationError(failure);
    const problem = await rejection(
      guard.canActivate(invocation(SampleController, 'list', bearer()).context),
    );
    expect(problem.code).toBe('INVALID_TOKEN');
    expect(
      await counterValue(metrics, 'apihub_jwks_refresh_total', { outcome: 'no_matching_key' }),
    ).toBe(counted);
  });

  it('galat tak terduga dari verifier diteruskan apa adanya (menjadi 500)', async () => {
    const unexpected = new TypeError('bug verifier');
    verifier.outcome = unexpected;
    await expect(
      guard.canActivate(invocation(SampleController, 'list', bearer()).context),
    ).rejects.toBe(unexpected);
  });

  it('batas laju per subjek dengan header RateLimit-*; di atas batas 429 + Retry-After', async () => {
    const first = invocation(SampleController, 'list', bearer());
    await expect(guard.canActivate(first.context)).resolves.toBe(true);
    expect(first.headers['RateLimit-Limit']).toBe('2');
    expect(first.headers['RateLimit-Remaining']).toBe('1');
    await guard.canActivate(invocation(SampleController, 'list', bearer()).context);

    const third = invocation(SampleController, 'list', bearer());
    const problem = await rejection(guard.canActivate(third.context));
    expect(problem.code).toBe('RATE_LIMITED');
    expect(Number(problem.headers['Retry-After'])).toBeGreaterThan(0);
    expect(third.headers['RateLimit-Remaining']).toBe('0');
    expect(identity.calls).toHaveLength(2);

    verifier.outcome = { ...CLAIMS, subject: 'kc-lain' };
    await expect(
      guard.canActivate(invocation(SampleController, 'list', bearer()).context),
    ).resolves.toBe(true);
  });

  it.each<[IdentityResolution['status'], string]>([
    ['disabled', 'Akun Anda dinonaktifkan.'],
    ['unregistered', 'Akun Anda belum terdaftar di API HUB.'],
  ])('pengguna %s: 403 FORBIDDEN', async (status, detail) => {
    identity.resolution = { status } as IdentityResolution;
    const problem = await rejection(
      guard.canActivate(invocation(SampleController, 'list', bearer()).context),
    );
    expect(problem.code).toBe('FORBIDDEN');
    expect(problem.detail).toBe(detail);
  });

  it('kebijakan peran: peran dibaca dari basis data, bukan token', async () => {
    identity.resolution = { status: 'active', principal: principal(new Set(['auditor'])) };
    const problem = await rejection(
      guard.canActivate(invocation(SampleController, 'suspend', bearer()).context),
    );
    expect(problem.code).toBe('FORBIDDEN');

    identity.resolution = { status: 'active', principal: principal(new Set(['operator'])) };
    const allowed = invocation(SampleController, 'suspend', bearer());
    await expect(guard.canActivate(allowed.context)).resolves.toBe(true);
    expect(allowed.request.principal?.roles.has('operator')).toBe(true);
  });

  it('request ID dan IP sumber diteruskan ke resolusi identitas bila ada', async () => {
    const withMeta = {
      ...bearer(),
      id: 'req-0001',
      ip: '10.20.30.40',
    } as Partial<ApiRequest>;
    await guard.canActivate(invocation(SampleController, 'list', withMeta).context);
    await guard.canActivate(invocation(SampleController, 'list', bearer()).context);
    expect(identity.calls.map((call) => call.meta)).toEqual([
      { requestId: 'req-0001', sourceIp: '10.20.30.40' },
      {},
    ]);
  });
});
