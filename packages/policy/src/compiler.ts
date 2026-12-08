import type { ProductEnvironment } from '@apihub/contracts';
import type { Constraint } from './constraints.js';
import {
  CLIENT_POLICY_SCHEMA_VERSION,
  clientPolicySchema,
  type ClientPolicy,
  type ClientStatus,
  type ConstraintPolicy,
  type GrantPolicy,
} from './schema.js';

export interface CompileResourceInput {
  readonly fields: readonly string[];
  readonly constraints: readonly Constraint[];
}

export interface CompileGrantInput {
  readonly grantId: string;
  readonly product: string;
  /** Status grant di PostgreSQL; hanya `active` dan `suspended` yang dimuat ke snapshot. */
  readonly status: string;
  readonly validFrom: Date;
  readonly validUntil: Date;
  readonly scopes: readonly string[];
  readonly policyVersion: string;
  readonly resources: Readonly<Record<string, CompileResourceInput>>;
}

export interface CompileInput {
  readonly clientId: string;
  readonly applicationId: string;
  readonly environment: ProductEnvironment;
  readonly clientStatus: ClientStatus;
  /** `oauth_clients.policy_generation` (BIGINT). */
  readonly generation: number | bigint;
  readonly limits: { readonly perMinute: number; readonly perDay: number };
  readonly grants: readonly CompileGrantInput[];
  readonly compiledAt: Date;
}

export class PolicyCompileError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PolicyCompileError';
  }
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function compileConstraint(constraint: Constraint): ConstraintPolicy {
  const value = Array.isArray(constraint.value)
    ? [...new Set(constraint.value as readonly (string | number)[])]
    : (constraint.value as string | number);
  return { attribute: constraint.attribute, op: constraint.op, value };
}

function compileGrant(grant: CompileGrantInput): GrantPolicy {
  const resources: GrantPolicy['resources'] = {};
  for (const code of Object.keys(grant.resources).sort()) {
    const resource = grant.resources[code];
    if (!resource) continue;
    resources[code] = {
      fields: sortedUnique(resource.fields),
      constraints: [...resource.constraints]
        .map(compileConstraint)
        .sort((left, right) =>
          `${left.attribute}:${left.op}`.localeCompare(`${right.attribute}:${right.op}`),
        ),
    };
  }
  return {
    grant_id: grant.grantId,
    product: grant.product,
    status: grant.status as GrantPolicy['status'],
    valid_from: grant.validFrom.toISOString(),
    valid_until: grant.validUntil.toISOString(),
    scopes: sortedUnique(grant.scopes),
    policy_version: grant.policyVersion,
    resources,
  };
}

/**
 * Kompilasi `ClientPolicy` dari baris PostgreSQL (ADR-003). Hasil deterministik untuk input yang
 * sama sehingga jalur cepat dan jalur terjamin menghasilkan snapshot identik.
 */
export function compileClientPolicy(input: CompileInput): ClientPolicy {
  const generation =
    typeof input.generation === 'bigint' ? Number(input.generation) : input.generation;
  if (!Number.isSafeInteger(generation) || generation < 0) {
    throw new PolicyCompileError('generation di luar rentang bilangan bulat aman.');
  }
  const grants = input.grants
    .filter((grant) => grant.status === 'active' || grant.status === 'suspended')
    .map(compileGrant)
    .sort((left, right) => left.grant_id.localeCompare(right.grant_id));

  const candidate: ClientPolicy = {
    schema_version: CLIENT_POLICY_SCHEMA_VERSION,
    client_id: input.clientId,
    application_id: input.applicationId,
    environment: input.environment,
    client_status: input.clientStatus,
    generation,
    compiled_at: input.compiledAt.toISOString(),
    limits: { per_minute: input.limits.perMinute, per_day: input.limits.perDay },
    grants,
  };
  const parsed = clientPolicySchema.safeParse(candidate);
  if (!parsed.success) {
    throw new PolicyCompileError('Snapshot hasil kompilasi tidak sesuai skema ClientPolicy v1.', {
      cause: parsed.error,
    });
  }
  return parsed.data;
}
