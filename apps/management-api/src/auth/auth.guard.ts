import { ApiProblem } from '@apihub/contracts';
import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import type { ManagementConfig } from '../config.js';
import type { ManagementMetrics } from '../metrics.js';
import { CONFIG, METRICS, TOKEN_VERIFIER } from '../tokens.js';
import { AccessPolicy } from './access-policy.decorator.js';
import { IdentityService } from './identity.service.js';
import { hasAnyRole, type Principal } from './principal.js';
import { FixedWindowRateLimiter } from './rate-limiter.js';
import { TokenVerificationError, type TokenVerifier } from './token-verifier.js';

/** Request Express setelah melewati `AuthGuard`. `id` (request ID) diisi pino-http. */
export interface ApiRequest extends Request {
  principal?: Principal;
}

const BEARER_PATTERN = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/;
const MAX_TOKEN_LENGTH = 8_192;

function bearerToken(header: string | undefined): string | null {
  if (!header || header.length > MAX_TOKEN_LENGTH + 7) return null;
  const match = BEARER_PATTERN.exec(header);
  return match?.[1] ?? null;
}

function invalidToken(cause?: unknown): ApiProblem {
  return new ApiProblem('INVALID_TOKEN', {
    headers: { 'WWW-Authenticate': 'Bearer error="invalid_token"' },
    ...(cause ? { cause } : {}),
  });
}

export function requestIdOf(request: ApiRequest): string | undefined {
  return typeof request.id === 'string' ? request.id : undefined;
}

/**
 * Guard global: kebijakan endpoint wajib ada (tolak secara default), token diverifikasi, batas
 * laju per pengguna dihitung, lalu pengguna dan perannya dimuat dari basis data (SDD §8.2).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly limiter: FixedWindowRateLimiter;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(METRICS) private readonly metrics: ManagementMetrics,
    @Inject(CONFIG) config: ManagementConfig,
  ) {
    this.limiter = new FixedWindowRateLimiter(config.RATE_LIMIT_PER_MINUTE);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policy = this.reflector.getAllAndOverride(AccessPolicy, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!policy) throw new ApiProblem('FORBIDDEN');
    if (policy.kind === 'public') return true;

    const http = context.switchToHttp();
    const request = http.getRequest<ApiRequest>();
    const response = http.getResponse<Response>();
    const token = bearerToken(request.headers.authorization);
    if (!token) throw invalidToken();

    let claims;
    try {
      claims = await this.verifier.verify(token);
    } catch (error) {
      if (!(error instanceof TokenVerificationError)) throw error;
      if (error.failure === 'jwks_unavailable') {
        this.metrics.jwksRefresh.inc({ outcome: 'failure' });
        throw new ApiProblem('UPSTREAM_UNAVAILABLE', {
          detail: 'Penyedia identitas tidak dapat dihubungi; coba lagi.',
          headers: { 'Retry-After': '5' },
          cause: error,
        });
      }
      if (error.failure === 'no_matching_key')
        this.metrics.jwksRefresh.inc({ outcome: 'no_matching_key' });
      throw invalidToken(error);
    }

    const decision = this.limiter.consume(claims.subject);
    response.setHeader('RateLimit-Limit', String(decision.limit));
    response.setHeader('RateLimit-Remaining', String(decision.remaining));
    response.setHeader('RateLimit-Reset', String(decision.resetSeconds));
    if (!decision.allowed) {
      throw new ApiProblem('RATE_LIMITED', {
        headers: { 'Retry-After': String(decision.resetSeconds) },
      });
    }

    const requestId = requestIdOf(request);
    const resolution = await this.identity.resolve(claims, {
      ...(requestId ? { requestId } : {}),
      ...(request.ip ? { sourceIp: request.ip } : {}),
    });
    if (resolution.status !== 'active') {
      throw new ApiProblem('FORBIDDEN', {
        detail:
          resolution.status === 'disabled'
            ? 'Akun Anda dinonaktifkan.'
            : 'Akun Anda belum terdaftar di API HUB.',
      });
    }
    if (policy.kind === 'roles' && !hasAnyRole(resolution.principal, policy.roles)) {
      throw new ApiProblem('FORBIDDEN');
    }
    request.principal = resolution.principal;
    return true;
  }
}
