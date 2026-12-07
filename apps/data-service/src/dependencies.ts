import type { TokenKeySource } from './auth/token-verifier.js';
import type { SecurityEventSink } from './guard/record-guard.js';
import type { ReadinessProbe } from './health/readiness.js';
import type { PolicyStore } from './policy/policy-resolver.js';
import type { QuotaCounter } from './quota/rate-limiter.js';

/** Semua I/O Data Service selain sistem sumber. Produksi: `createRuntime`; uji: pengganti di memori. */
export interface DataServiceDependencies {
  readonly tokenKeys: TokenKeySource;
  readonly policyStore: PolicyStore;
  readonly quotaCounter: QuotaCounter;
  readonly securityEvents: SecurityEventSink;
  readonly readiness: readonly ReadinessProbe[];
  /** Mendaftarkan penerima pesan invalidasi kebijakan (`client_id` atau `*`). */
  onInvalidation(handler: (target: string) => void): void;
  close(): Promise<void>;
}
