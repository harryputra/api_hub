import { z } from 'zod';
import { CONSTRAINT_OPERATORS, ENVIRONMENTS } from '@apihub/contracts';

export const CLIENT_POLICY_SCHEMA_VERSION = 1 as const;

export const CLIENT_STATUSES = ['active', 'rotating', 'disabled', 'revoked'] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

/** Status grant yang dimuat snapshot; grant lain tidak pernah masuk (SDD §7.5). */
export const SNAPSHOT_GRANT_STATUSES = ['active', 'suspended'] as const;
export type SnapshotGrantStatus = (typeof SNAPSHOT_GRANT_STATUSES)[number];

const scalarSchema = z.union([z.string().min(1).max(64), z.number().int()]);

export const constraintPolicySchema = z.strictObject({
  attribute: z.string().min(1).max(64),
  op: z.enum(CONSTRAINT_OPERATORS),
  value: z.union([scalarSchema, z.array(scalarSchema).min(1).max(100)]),
});

export const resourcePolicySchema = z.strictObject({
  fields: z.array(z.string().min(1).max(64)).max(200),
  constraints: z.array(constraintPolicySchema).max(50),
});

export const grantPolicySchema = z.strictObject({
  grant_id: z.uuid(),
  product: z.string().min(1).max(64),
  status: z.enum(SNAPSHOT_GRANT_STATUSES),
  valid_from: z.iso.datetime(),
  valid_until: z.iso.datetime(),
  scopes: z.array(z.string().min(1).max(96)).max(50),
  policy_version: z.string().min(1).max(32),
  resources: z.record(z.string().min(1).max(64), resourcePolicySchema),
});

/** Kontrak `ClientPolicy` versi 1 (SDD §7.5). */
export const clientPolicySchema = z.strictObject({
  schema_version: z.literal(CLIENT_POLICY_SCHEMA_VERSION),
  client_id: z.string().min(1).max(120),
  application_id: z.uuid(),
  environment: z.enum(ENVIRONMENTS),
  client_status: z.enum(CLIENT_STATUSES),
  generation: z.number().int().nonnegative(),
  compiled_at: z.iso.datetime(),
  limits: z.strictObject({
    per_minute: z.number().int().positive(),
    per_day: z.number().int().positive(),
  }),
  grants: z.array(grantPolicySchema).max(500),
});

export type ConstraintPolicy = z.infer<typeof constraintPolicySchema>;
export type ResourcePolicy = z.infer<typeof resourcePolicySchema>;
export type GrantPolicy = z.infer<typeof grantPolicySchema>;
export type ClientPolicy = z.infer<typeof clientPolicySchema>;

/**
 * Mengurai snapshot dari Redis. Snapshot yang rusak atau tidak sesuai skema dikembalikan sebagai
 * `null` agar pemanggil menolak secara aman (*fail closed*).
 */
export function parseClientPolicy(json: string): ClientPolicy | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = clientPolicySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
