import { ApiProblem } from '@apihub/contracts';
import type { z } from 'zod';

const MAX_REPORTED_ISSUES = 10;
const MAX_ISSUE_LENGTH = 160;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function describeIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.map((segment) => String(segment)).join('.') || '(body)';
  const text = `${path}: ${issue.message}`;
  return text.length > MAX_ISSUE_LENGTH ? `${text.slice(0, MAX_ISSUE_LENGTH - 1)}…` : text;
}

/**
 * Validasi body dengan skema `zod` dari `packages/contracts` (SDD §8.4). Galat menjadi 400
 * `INVALID_BODY` yang menyebut jalur field dan aturannya, tanpa menyalin nilai yang dikirim.
 */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const issues = result.error.issues.slice(0, MAX_REPORTED_ISSUES).map(describeIssue);
  const more = result.error.issues.length > MAX_REPORTED_ISSUES ? ' (dan galat lain)' : '';
  throw new ApiProblem('INVALID_BODY', {
    detail: `Body request tidak valid: ${issues.join('; ')}${more}.`,
  });
}

/** ID sumber daya Management API berupa UUID; format lain ditolak 400 sebelum menyentuh basis data. */
export function parseUuidParameter(value: string, name: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new ApiProblem('INVALID_PARAMETER', { detail: `Parameter ${name} harus berupa UUID.` });
  }
  return value.toLowerCase();
}
