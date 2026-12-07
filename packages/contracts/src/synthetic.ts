/**
 * Unit organisasi SINTETIS untuk dev, demo, dan CI (SDD §12.3: 12 unit). Kode TRIN dan TMS
 * dipakai contoh SDD; sisanya rekaan. Bukan struktur organisasi resmi Polman Bandung dan tidak
 * pernah dimuat ke produksi: struktur resmi dimuat seed esensial setelah daftarnya disahkan.
 */
export const SYNTHETIC_ORGANIZATION_UNITS = [
  { code: 'TRIN', name: 'Unit TRIN (sintetis)' },
  { code: 'TMS', name: 'Unit TMS (sintetis)' },
  { code: 'TPM', name: 'Unit TPM (sintetis)' },
  { code: 'TPL', name: 'Unit TPL (sintetis)' },
  { code: 'TOM', name: 'Unit TOM (sintetis)' },
  { code: 'TME', name: 'Unit TME (sintetis)' },
  { code: 'TMI', name: 'Unit TMI (sintetis)' },
  { code: 'TIN', name: 'Unit TIN (sintetis)' },
  { code: 'MBI', name: 'Unit MBI (sintetis)' },
  { code: 'PPM', name: 'Unit PPM (sintetis)' },
  { code: 'PEM', name: 'Unit PEM (sintetis)' },
  { code: 'AKT', name: 'Unit AKT (sintetis)' },
] as const;

/** `sub` tetap service account `apihub-e2e` (realm `apihub-portal`, hanya non-produksi). */
export const E2E_ADMIN_SUBJECT = '5d3b2c1a-0e2e-4a11-9e2e-00000000e2e1';
