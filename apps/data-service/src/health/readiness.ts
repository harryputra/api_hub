/** Pemeriksaan kesiapan `/api/health`: Redis terjangkau dan JWKS termuat (SDD §5.1 modul health). */
export interface ReadinessProbe {
  readonly name: string;
  check(): Promise<boolean>;
}
