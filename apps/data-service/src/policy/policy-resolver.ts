import { ApiProblem } from '@apihub/contracts';
import {
  evaluateMeta,
  INVALIDATE_ALL,
  parseClientPolicy,
  POLICY_TIMING,
  type ClientPolicy,
} from '@apihub/policy';

/** Keadaan global kebijakan: heartbeat `policy:meta` dan daftar tolak darurat. */
export interface PolicyGlobalState {
  readonly meta: Readonly<Record<string, string>> | null;
  readonly denylist: ReadonlySet<string>;
}

/** Akses baca ke Redis kebijakan; diimplementasikan `RedisPolicyStore`, diganti di uji. */
export interface PolicyStore {
  readGlobal(): Promise<PolicyGlobalState>;
  /** JSON snapshot `ClientPolicy` atau `null` bila client tidak punya snapshot. */
  readSnapshot(clientId: string): Promise<string | null>;
}

export type PolicyUnavailableReason =
  | 'redis_unreachable'
  | 'meta_stale'
  | 'meta_missing'
  | 'snapshot_invalid'
  | 'quota_unavailable';

/** 503 `POLICY_UNAVAILABLE`: kebijakan tidak dapat dipastikan sehingga request ditolak (fail closed). */
export class PolicyUnavailableError extends ApiProblem {
  constructor(
    readonly reason: PolicyUnavailableReason,
    cause?: unknown,
  ) {
    super('POLICY_UNAVAILABLE', { headers: { 'Retry-After': '5' }, cause });
  }
}

export type PolicyLookup =
  | { readonly kind: 'policy'; readonly policy: ClientPolicy }
  | { readonly kind: 'denied'; readonly code: 'NO_ACTIVE_GRANT'; readonly reason: 'no_snapshot' }
  | { readonly kind: 'denied'; readonly code: 'CLIENT_DISABLED'; readonly reason: 'denylisted' };

export type PolicyLookupResult = 'hit' | 'refresh' | 'stale_fallback' | 'unavailable';

export interface PolicyTiming {
  readonly l1TtlMs: number;
  readonly l1MaxStaleMs: number;
  readonly metaMaxAgeMs: number;
  readonly denylistRefreshMs: number;
}

interface Timed<T> {
  readonly value: T;
  readonly fetchedAt: number;
}

/**
 * Resolusi `ClientPolicy` ADR-003: cache L1 10 detik, dipakai sampai 30 detik bila Redis gagal, lalu
 * 503. Pesan invalidasi menghapus entri dan memaksa daftar tolak disegarkan. Hasil pengambilan yang
 * dimulai sebelum invalidasi tidak disimpan ke L1, agar pencabutan tidak tertahan cache.
 */
export class PolicyResolver {
  private readonly entries = new Map<string, Timed<ClientPolicy | null>>();
  private readonly inflight = new Map<string, Promise<Timed<ClientPolicy | null>>>();
  private global: Timed<PolicyGlobalState> | undefined;
  private globalInflight: Promise<Timed<PolicyGlobalState>> | undefined;
  private globalForced = false;
  private epoch = 0;

  constructor(
    private readonly store: PolicyStore,
    private readonly observe: (result: PolicyLookupResult) => void = () => undefined,
    private readonly timing: PolicyTiming = POLICY_TIMING,
  ) {}

  async resolve(clientId: string, now: number): Promise<PolicyLookup> {
    const global = await this.currentGlobal(now);
    const meta = evaluateMeta(global.value.meta, new Date(now), this.timing.metaMaxAgeMs);
    if (meta !== 'fresh') {
      this.observe('unavailable');
      throw new PolicyUnavailableError(meta === 'stale' ? 'meta_stale' : 'meta_missing');
    }
    if (global.value.denylist.has(clientId)) {
      return { kind: 'denied', code: 'CLIENT_DISABLED', reason: 'denylisted' };
    }
    const entry = await this.currentEntry(clientId, now);
    if (entry.value === null) return { kind: 'denied', code: 'NO_ACTIVE_GRANT', reason: 'no_snapshot' };
    return { kind: 'policy', policy: entry.value };
  }

  /** Dipanggil saat pesan invalidasi diterima: `*` mengosongkan seluruh L1. */
  invalidate(target: string): void {
    this.epoch += 1;
    this.globalForced = true;
    if (target === INVALIDATE_ALL) {
      this.entries.clear();
      this.inflight.clear();
      return;
    }
    this.entries.delete(target);
    this.inflight.delete(target);
  }

  private async currentGlobal(now: number): Promise<Timed<PolicyGlobalState>> {
    const cached = this.global;
    if (cached && !this.globalForced && now - cached.fetchedAt < this.timing.denylistRefreshMs) {
      return cached;
    }
    try {
      return await this.refreshGlobal(now);
    } catch (error) {
      if (cached && now - cached.fetchedAt <= this.timing.l1MaxStaleMs) {
        this.observe('stale_fallback');
        return cached;
      }
      this.observe('unavailable');
      throw new PolicyUnavailableError('redis_unreachable', error);
    }
  }

  private refreshGlobal(now: number): Promise<Timed<PolicyGlobalState>> {
    if (this.globalInflight) return this.globalInflight;
    const startEpoch = this.epoch;
    const pending = this.store
      .readGlobal()
      .then((value) => {
        const entry = { value, fetchedAt: now };
        this.global = entry;
        if (this.epoch === startEpoch) this.globalForced = false;
        return entry;
      })
      .finally(() => {
        if (this.globalInflight === pending) this.globalInflight = undefined;
      });
    this.globalInflight = pending;
    return pending;
  }

  private async currentEntry(clientId: string, now: number): Promise<Timed<ClientPolicy | null>> {
    const cached = this.entries.get(clientId);
    if (cached && now - cached.fetchedAt < this.timing.l1TtlMs) {
      this.observe('hit');
      return cached;
    }
    try {
      const entry = await this.fetchEntry(clientId, now);
      this.observe('refresh');
      return entry;
    } catch (error) {
      if (error instanceof PolicyUnavailableError) {
        this.observe('unavailable');
        throw error;
      }
      if (cached && now - cached.fetchedAt <= this.timing.l1MaxStaleMs) {
        this.observe('stale_fallback');
        return cached;
      }
      this.observe('unavailable');
      throw new PolicyUnavailableError('redis_unreachable', error);
    }
  }

  private fetchEntry(clientId: string, now: number): Promise<Timed<ClientPolicy | null>> {
    const existing = this.inflight.get(clientId);
    if (existing) return existing;
    const startEpoch = this.epoch;
    const pending = this.store
      .readSnapshot(clientId)
      .then((raw) => {
        const policy = raw === null ? null : parseClientPolicy(raw);
        // Snapshot rusak atau milik client lain adalah galat penulis; jangan pernah ditebak.
        if (raw !== null && (policy === null || policy.client_id !== clientId)) {
          throw new PolicyUnavailableError('snapshot_invalid');
        }
        const current = this.entries.get(clientId)?.value;
        if (policy && current && policy.generation < current.generation) {
          return { value: current, fetchedAt: now };
        }
        const entry = { value: policy, fetchedAt: now };
        if (this.epoch === startEpoch) this.entries.set(clientId, entry);
        return entry;
      })
      .finally(() => {
        if (this.inflight.get(clientId) === pending) this.inflight.delete(clientId);
      });
    this.inflight.set(clientId, pending);
    return pending;
  }
}
