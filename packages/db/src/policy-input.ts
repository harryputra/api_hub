import { ENVIRONMENTS, type ProductEnvironment } from '@apihub/contracts';
import {
  CLIENT_STATUSES,
  type ClientStatus,
  type CompileGrantInput,
  type CompileInput,
  type CompileResourceInput,
  type Constraint,
  type Scalar,
} from '@apihub/policy';
import { Prisma, type DbClient, type PrismaClient } from './client.js';

/** Batas laju R0 berasal dari konfigurasi; kuota per aplikasi baru ada di R2. */
export interface PolicyLimits {
  readonly perMinute: number;
  readonly perDay: number;
}

export interface PolicyLoadOptions {
  readonly limits: PolicyLimits;
  readonly now?: Date;
}

export class PolicyDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyDataError';
  }
}

function asClientStatus(value: string): ClientStatus {
  if ((CLIENT_STATUSES as readonly string[]).includes(value)) return value as ClientStatus;
  throw new PolicyDataError(`Status client tidak dikenal: ${value}`);
}

function asEnvironment(value: string): ProductEnvironment {
  if ((ENVIRONMENTS as readonly string[]).includes(value)) return value as ProductEnvironment;
  throw new PolicyDataError(`Environment tidak dikenal: ${value}`);
}

function isScalar(value: unknown): value is Scalar {
  return typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value));
}

/** `operand` JSONB divalidasi ulang saat dibaca: data rusak tidak boleh menjadi snapshot. */
function parseOperand(operand: Prisma.JsonValue): Scalar | readonly Scalar[] {
  if (isScalar(operand)) return operand;
  if (Array.isArray(operand) && operand.length > 0 && operand.every(isScalar))
    return operand as Scalar[];
  throw new PolicyDataError('Operand batas grant tidak valid.');
}

function asOperator(value: string): Constraint['op'] {
  if (value === 'eq' || value === 'in' || value === 'gte' || value === 'lte') return value;
  throw new PolicyDataError(`Operator batas tidak dikenal: ${value}`);
}

const grantPolicyInclude = {
  product: { select: { code: true } },
  policyVersion: { select: { code: true } },
  scopes: { select: { scope: { select: { code: true } } } },
  fields: { select: { field: { select: { name: true, resource: { select: { code: true } } } } } },
  constraints: {
    select: {
      operator: true,
      operand: true,
      attribute: { select: { attribute: true, resource: { select: { code: true } } } },
    },
  },
} satisfies Prisma.AccessGrantInclude;

type GrantForPolicy = Prisma.AccessGrantGetPayload<{ include: typeof grantPolicyInclude }>;

function toCompileGrant(grant: GrantForPolicy): CompileGrantInput {
  const resources = new Map<string, { fields: string[]; constraints: Constraint[] }>();
  const resourceFor = (code: string) => {
    let entry = resources.get(code);
    if (!entry) {
      entry = { fields: [], constraints: [] };
      resources.set(code, entry);
    }
    return entry;
  };
  for (const entitlement of grant.fields) {
    resourceFor(entitlement.field.resource.code).fields.push(entitlement.field.name);
  }
  for (const constraint of grant.constraints) {
    resourceFor(constraint.attribute.resource.code).constraints.push({
      attribute: constraint.attribute.attribute,
      op: asOperator(constraint.operator),
      value: parseOperand(constraint.operand),
    });
  }
  const compiled: Record<string, CompileResourceInput> = {};
  for (const [code, resource] of resources) compiled[code] = resource;
  return {
    grantId: grant.id,
    product: grant.product.code,
    status: grant.status,
    validFrom: grant.validFrom,
    validUntil: grant.validUntil,
    scopes: grant.scopes.map((entry) => entry.scope.code),
    policyVersion: grant.policyVersion.code,
    resources: compiled,
  };
}

/**
 * Membaca bahan `ClientPolicy` satu client. Wajib dipanggil di transaksi REPEATABLE READ agar
 * `generation` sesuai dengan isinya (ADR-003 §1). Mengembalikan `null` bila client tidak ada.
 */
export async function loadPolicyInputInTransaction(
  tx: DbClient,
  clientId: string,
  options: PolicyLoadOptions,
): Promise<CompileInput | null> {
  const client = await tx.oAuthClient.findUnique({
    where: { keycloakClientId: clientId },
    select: {
      keycloakClientId: true,
      status: true,
      policyGeneration: true,
      appEnvironmentId: true,
      appEnvironment: { select: { applicationId: true, environment: true } },
    },
  });
  if (!client) return null;
  const grants = await tx.accessGrant.findMany({
    where: { appEnvironmentId: client.appEnvironmentId, status: { in: ['active', 'suspended'] } },
    include: grantPolicyInclude,
    orderBy: { id: 'asc' },
  });
  return {
    clientId: client.keycloakClientId,
    applicationId: client.appEnvironment.applicationId,
    environment: asEnvironment(client.appEnvironment.environment),
    clientStatus: asClientStatus(client.status),
    generation: client.policyGeneration,
    limits: options.limits,
    grants: grants.map(toCompileGrant),
    compiledAt: options.now ?? new Date(),
  };
}

/** `loadPolicyInputInTransaction` dalam transaksi baca REPEATABLE READ tersendiri. */
export async function loadPolicyInput(
  db: PrismaClient,
  clientId: string,
  options: PolicyLoadOptions,
): Promise<CompileInput | null> {
  return db.$transaction((tx) => loadPolicyInputInTransaction(tx, clientId, options), {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
}
