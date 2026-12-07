import { z } from 'zod';
import { CONSTRAINT_OPERATORS } from './catalog.js';
import { ORGANIZATION_CODE_PATTERN } from './publications.js';

export const MANAGEMENT_PREFIX = '/management/v1';

export const ENVIRONMENTS = ['sandbox', 'production'] as const;
export type ProductEnvironment = (typeof ENVIRONMENTS)[number];

export const APPLICATION_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,98}[a-z0-9]$/;
export const SCOPE_CODE_PATTERN = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;
const CODE_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
const FIELD_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_GRANT_DAYS = 366;

/** Format `keycloak_client_id` TBL-27: `<slug-aplikasi>-<environment>`, sama dengan klaim `azp`. */
export function keycloakClientIdFor(slug: string, environment: ProductEnvironment): string {
  return `${slug}-${environment}`;
}

const scalarSchema = z.union([z.string().min(1).max(64), z.number().int()]);

export const constraintSchema = z.strictObject({
  attribute: z.string().regex(FIELD_NAME_PATTERN),
  op: z.enum(CONSTRAINT_OPERATORS),
  value: z.union([scalarSchema, z.array(scalarSchema).min(1).max(100)]),
});

export type ConstraintInput = z.infer<typeof constraintSchema>;

const resourceGrantSchema = z.strictObject({
  fields: z.array(z.string().regex(FIELD_NAME_PATTERN)).min(1).max(100),
  constraints: z.array(constraintSchema).max(20).default([]),
});

/**
 * API-30 `POST /management/v1/admin/bootstrap-grants` (R0). Membuat permohonan bertipe
 * `bootstrap` yang langsung disetujui dengan alasan tertulis, lalu grant aktif (SDD §5.2).
 */
export const bootstrapGrantRequestSchema = z
  .strictObject({
    application: z.strictObject({
      slug: z.string().regex(APPLICATION_SLUG_PATTERN),
      name: z.string().trim().min(3).max(160),
      organization_code: z.string().regex(ORGANIZATION_CODE_PATTERN),
      purpose: z.string().trim().min(10).max(2000),
      owner_email: z.email().max(255),
    }),
    environment: z.enum(ENVIRONMENTS),
    product: z.string().regex(CODE_PATTERN),
    scopes: z.array(z.string().max(96).regex(SCOPE_CODE_PATTERN)).min(1).max(20),
    resources: z
      .record(z.string().regex(CODE_PATTERN), resourceGrantSchema)
      .refine((value) => Object.keys(value).length > 0, 'Minimal satu resource.'),
    valid_from: z.iso.datetime().optional(),
    valid_until: z.iso.datetime(),
    reason: z.string().trim().min(10).max(500),
  })
  .superRefine((value, ctx) => {
    const from = value.valid_from ? Date.parse(value.valid_from) : Date.now();
    const until = Date.parse(value.valid_until);
    if (until <= from) {
      ctx.addIssue({
        code: 'custom',
        path: ['valid_until'],
        message: 'valid_until harus setelah valid_from.',
      });
    }
    if (until - from > MAX_GRANT_DAYS * 24 * 3600 * 1000) {
      ctx.addIssue({
        code: 'custom',
        path: ['valid_until'],
        message: 'Masa grant maksimum 12 bulan.',
      });
    }
  });

export type BootstrapGrantRequest = z.infer<typeof bootstrapGrantRequestSchema>;

/** API-26 `POST /grants/{id}/suspend|resume|revoke`. */
export const grantActionRequestSchema = z.strictObject({
  reason: z.string().trim().min(10).max(500),
  /** Optimistic lock: bila diisi, harus sama dengan `version` grant saat ini. */
  expected_version: z.number().int().min(0).optional(),
});

export type GrantActionRequest = z.infer<typeof grantActionRequestSchema>;

export const GRANT_STATUSES = [
  'pending_provisioning',
  'active',
  'provisioning_failed',
  'suspended',
  'expired',
  'revoked',
] as const;
export type GrantStatus = (typeof GRANT_STATUSES)[number];

export type GrantAction = 'suspend' | 'resume' | 'revoke';

export interface GrantSummary {
  readonly id: string;
  readonly application_id: string;
  readonly environment: ProductEnvironment;
  readonly product: string;
  readonly status: GrantStatus;
  readonly valid_from: string;
  readonly valid_until: string;
  readonly version: number;
  readonly keycloak_client_id: string | null;
  readonly access_request_id: string;
}

export interface BootstrapGrantResponse {
  readonly grant: GrantSummary;
  readonly access_request_id: string;
  readonly policy_generation: number;
}

/** Respons API-26 suspend/resume/revoke; `policy_generation` `null` bila environment belum punya client. */
export interface GrantActionResponse {
  readonly grant: GrantSummary;
  readonly policy_generation: number | null;
}

/** Respons API-26 daftar grant satu aplikasi. */
export interface GrantListResponse {
  readonly data: readonly GrantSummary[];
}
