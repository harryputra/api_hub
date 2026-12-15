import {
  ApiProblem,
  DATA_ENDPOINTS,
  type DataEndpointDefinition,
  type DataOperationId,
} from '@apihub/contracts';
import { setAccessLogFields } from '@apihub/observability';
import {
  evaluateAccess,
  hasRequiredScopes,
  type AccessDenialCode,
  type AccessDenialReason,
  type ClientPolicy,
  type GrantPolicy,
  type ResourcePolicy,
} from '@apihub/policy';
import { Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { DataServiceConfig } from '../config.js';
import type { DataServiceMetrics } from '../metrics.js';
import { PolicyResolver, PolicyUnavailableError } from '../policy/policy-resolver.js';
import { RateLimiter } from '../quota/rate-limiter.js';
import { CONFIG, METRICS } from '../tokens.js';
import { TokenVerifier, type TokenRejectReason } from '../auth/token-verifier.js';

export interface AccessContext {
  readonly clientId: string;
  readonly policy: ClientPolicy;
  readonly grant: GrantPolicy;
  readonly resource: ResourcePolicy;
  readonly endpoint: DataEndpointDefinition;
  /** Awal pemrosesan (epoch ms) untuk anggaran total request 5 detik. */
  readonly startedAt: number;
}

function invalidToken(reason: TokenRejectReason | 'azp_mismatch'): ApiProblem {
  const error =
    reason === 'missing' ? 'Bearer realm="api-hub-data"' : 'Bearer error="invalid_token"';
  return new ApiProblem('INVALID_TOKEN', { headers: { 'WWW-Authenticate': error } });
}

/** Penolakan `evaluateAccess` ke Problem Details; alasan internal tidak pernah ikut ke client. */
export function denialProblem(
  code: AccessDenialCode,
  reason: AccessDenialReason,
  endpoint: DataEndpointDefinition,
): ApiProblem {
  if (code === 'INVALID_TOKEN') return invalidToken('azp_mismatch');
  if (code === 'INSUFFICIENT_SCOPE') {
    const scopes = endpoint.requiredScopes.join(' ');
    const detail =
      reason === 'token_scope_missing'
        ? `Token tidak memuat scope ${scopes}.`
        : `Grant aplikasi tidak memuat scope ${scopes}.`;
    return new ApiProblem(code, {
      detail,
      headers: { 'WWW-Authenticate': `Bearer error="insufficient_scope", scope="${scopes}"` },
    });
  }
  return new ApiProblem(code);
}

/**
 * Rantai keputusan setiap endpoint data: token, scope token, kebijakan (ADR-003), keputusan akses,
 * lalu kuota. Scope token diperiksa sebelum kebijakan agar kode penolakan sama dengan gateway (RT-06).
 * Setiap penolakan memberi kode katalog ke client dan alasan internal ke log akses.
 */
@Injectable()
export class DataAccessService {
  constructor(
    @Inject(CONFIG) private readonly config: DataServiceConfig,
    @Inject(METRICS) private readonly metrics: DataServiceMetrics,
    @Inject(TokenVerifier) private readonly verifier: TokenVerifier,
    @Inject(PolicyResolver) private readonly resolver: PolicyResolver,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  /** `target`: operasi katalog, atau definisi endpoint percobaan pilot ADR-015. */
  async authorize(
    req: Request,
    res: Response,
    target: DataOperationId | DataEndpointDefinition,
  ): Promise<AccessContext> {
    const startedAt = Date.now();
    const endpoint = typeof target === 'string' ? DATA_ENDPOINTS[target] : target;
    setAccessLogFields(res, { route: endpoint.path });

    const verification = await this.verifier.verify(req.headers.authorization);
    if (!verification.ok) {
      this.metrics.tokenRejections.inc({ reason: verification.reason });
      setAccessLogFields(res, { reason: `token_${verification.reason}` });
      throw invalidToken(verification.reason);
    }
    const clientId = verification.token.azp;
    setAccessLogFields(res, { client_id: clientId });
    if (!hasRequiredScopes(endpoint.requiredScopes, verification.token.scopes)) {
      setAccessLogFields(res, { reason: 'token_scope_missing' });
      throw denialProblem('INSUFFICIENT_SCOPE', 'token_scope_missing', endpoint);
    }

    let lookup;
    try {
      lookup = await this.resolver.resolve(clientId, startedAt);
    } catch (error) {
      if (error instanceof PolicyUnavailableError)
        setAccessLogFields(res, { reason: error.reason });
      throw error;
    }
    if (lookup.kind === 'denied') {
      setAccessLogFields(res, { reason: lookup.reason });
      throw new ApiProblem(lookup.code);
    }
    const { policy } = lookup;
    setAccessLogFields(res, {
      application_id: policy.application_id,
      policy_generation: policy.generation,
    });

    const decision = evaluateAccess({
      policy,
      azp: clientId,
      tokenScopes: verification.token.scopes,
      environment: this.config.SERVICE_ENVIRONMENT,
      endpoint,
      now: new Date(startedAt),
    });
    if (!decision.allowed) {
      setAccessLogFields(res, { reason: decision.reason });
      throw denialProblem(decision.code, decision.reason, endpoint);
    }

    try {
      const headers = await this.limiter.consume(clientId, policy.limits, startedAt);
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    } catch (error) {
      if (error instanceof PolicyUnavailableError)
        setAccessLogFields(res, { reason: error.reason });
      throw error;
    }
    return {
      clientId,
      policy,
      grant: decision.grant,
      resource: decision.resource,
      endpoint,
      startedAt,
    };
  }
}
