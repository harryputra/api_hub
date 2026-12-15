import { ApiProblem } from '@apihub/contracts';
import type { AttributeBounds } from '@apihub/policy';
import type { ResourceDescriptor } from '@apihub/source-descriptor';

export interface ListRequest {
  /** Filter efektif (irisan batas grant dan filter client), kunci = nama field kanonik. */
  readonly bounds: Readonly<Record<string, AttributeBounds>>;
  /** Status kursor yang sudah didekripsi dan diverifikasi ikatannya oleh Data Service. */
  readonly cursor?: string;
  readonly pageSize: number;
  /** Batas waktu absolut (epoch ms) dari anggaran total request. */
  readonly deadline: number;
  readonly requestId: string;
  readonly traceparent?: string;
}

export interface ListResult {
  /** Record kanonik berisi semua field deskriptor; guard dan proyeksi dilakukan pemanggil. */
  readonly records: readonly Record<string, unknown>[];
  /** Status kursor halaman berikutnya (belum dienkripsi), atau `null` di halaman terakhir. */
  readonly nextCursor: string | null;
  /** Ukuran halaman yang berlaku; kursor halaman bernomor mempertahankan ukuran awalnya. */
  readonly pageSize: number;
  readonly dataAsOf: string;
  readonly upstreamMs: number;
}

/** Satu resource deklaratif yang siap melayani daftar record. */
export interface ResourceEngine {
  readonly descriptor: ResourceDescriptor;
  list(request: ListRequest): Promise<ListResult>;
}

export type CallOutcome =
  'success' | 'timeout' | 'unavailable' | 'schema' | 'error' | 'bulkhead_full';

/** Pengamat untuk metrik; label tidak pernah memuat nilai parameter atau data. */
export interface EngineObserver {
  call(outcome: CallOutcome, elapsedMs: number): void;
  invalidRecords(count: number): void;
}

export const NOOP_OBSERVER: EngineObserver = {
  call: () => undefined,
  invalidRecords: () => undefined,
};

/** Lebih dari 10% record tidak valid berarti sumber rusak atau skemanya berubah (rencana pilot P-3). */
export const INVALID_RECORD_RATIO = 0.1;

export function assertInvalidRatio(total: number, invalid: number): void {
  if (invalid > total * INVALID_RECORD_RATIO) {
    throw new ApiProblem('UPSTREAM_ERROR', {
      detail: 'Terlalu banyak record tidak valid dari sistem sumber.',
    });
  }
}

export function invalidCursor(): ApiProblem {
  return new ApiProblem('INVALID_CURSOR');
}

export function nowIsoSeconds(now: number = Date.now()): string {
  return new Date(Math.floor(now / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}
