/**
 * Endpoint percobaan pilot ADR-015 (rencana pilot tahap A2–A4). Bukan bagian katalog produksi:
 * tidak dibangkitkan ke rute APISIX, tidak di-seed, dan Data Service hanya mendaftarkannya bila
 * `SOURCE_DESCRIPTORS_DIR` diisi. Resource diambil dari deskriptor (`resource`), sehingga satu grant
 * dapat dibandingkan antar-strategi untuk resource yang sama.
 */
export const PILOT_PATH_PREFIX = '/api/v1/pilot';

export interface PilotEndpointBinding {
  /** Id deskriptor resource ADR-015 sekaligus segmen terakhir jalur. */
  readonly descriptorId: string;
  readonly product: string;
  readonly requiredScopes: readonly string[];
}

export const PILOT_ENDPOINTS: readonly PilotEndpointBinding[] = [
  // Produk API-01: grant publikasi yang sama dipakai untuk membandingkan S1 dengan S2.
  {
    descriptorId: 'publications-s2',
    product: 'publication-records',
    requiredScopes: ['publication.records.read'],
  },
  {
    descriptorId: 'students-s3',
    product: 'pilot-academic-students',
    requiredScopes: ['academic.students.read'],
  },
  {
    descriptorId: 'students-s4',
    product: 'pilot-academic-students',
    requiredScopes: ['academic.students.read'],
  },
  {
    descriptorId: 'lecturers-s3',
    product: 'pilot-employee-lecturers',
    requiredScopes: ['employee.lecturers.read'],
  },
];

export function pilotEndpointPath(descriptorId: string): string {
  return `${PILOT_PATH_PREFIX}/${descriptorId}`;
}

export function findPilotEndpoint(descriptorId: string): PilotEndpointBinding | undefined {
  return PILOT_ENDPOINTS.find((binding) => binding.descriptorId === descriptorId);
}
