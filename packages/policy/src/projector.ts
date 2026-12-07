export type ProjectionResult =
  | { readonly ok: true; readonly fields: readonly string[] }
  | { readonly ok: false; readonly notEntitled: readonly string[] };

/**
 * Menentukan field yang boleh keluar (ADR-013 proyeksi field): katalog ∩ entitlement, lalu ∩ field
 * yang diminta lewat `fields` bila ada. Field di luar katalog tidak pernah lolos walaupun ada di
 * entitlement. Field yang diminta tetapi tidak di-entitle menghasilkan penolakan.
 */
export function resolveProjection(
  catalogFields: readonly string[],
  entitledFields: readonly string[],
  requestedFields?: readonly string[],
): ProjectionResult {
  const entitled = new Set(entitledFields.filter((field) => catalogFields.includes(field)));
  if (requestedFields === undefined) {
    return { ok: true, fields: catalogFields.filter((field) => entitled.has(field)) };
  }
  const notEntitled = requestedFields.filter((field) => !entitled.has(field));
  if (notEntitled.length > 0) return { ok: false, notEntitled };
  const requested = new Set(requestedFields);
  return { ok: true, fields: catalogFields.filter((field) => requested.has(field)) };
}

/** Field Projector: membangun objek baru yang hanya memuat field yang diizinkan. */
export function projectRecord(
  record: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): Record<string, unknown> {
  const projected: Record<string, unknown> = {};
  for (const field of fields) {
    if (Object.hasOwn(record, field)) projected[field] = record[field];
  }
  return projected;
}
