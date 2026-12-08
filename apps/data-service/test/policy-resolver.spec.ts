import { ApiProblem } from '@apihub/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PolicyResolver,
  PolicyUnavailableError,
  type PolicyLookupResult,
} from '../src/policy/policy-resolver.js';
import { CLIENT_ID, clientPolicy, MemoryPolicyStore } from './support.js';

const T0 = Date.parse('2026-12-08T00:00:00Z');

async function unavailableReason(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PolicyUnavailableError) {
      expect(error).toBeInstanceOf(ApiProblem);
      expect(error.status).toBe(503);
      expect(error.headers['Retry-After']).toBe('5');
      return error.reason;
    }
    throw error;
  }
  throw new Error('Seharusnya 503 POLICY_UNAVAILABLE.');
}

describe('PolicyResolver (ADR-003)', () => {
  let store: MemoryPolicyStore;
  let observed: PolicyLookupResult[];
  let resolver: PolicyResolver;

  beforeEach(() => {
    store = new MemoryPolicyStore();
    store.meta = { refreshed_at: new Date(T0 - 60_000).toISOString() };
    store.setPolicy(clientPolicy());
    observed = [];
    resolver = new PolicyResolver(store, (result) => observed.push(result));
  });

  it('mengembalikan snapshot dan memakai L1 selama 10 detik', async () => {
    const first = await resolver.resolve(CLIENT_ID, T0);
    expect(first).toEqual({ kind: 'policy', policy: clientPolicy() });
    await resolver.resolve(CLIENT_ID, T0 + 9_999);
    expect(store.snapshotReads).toBe(1);
    await resolver.resolve(CLIENT_ID, T0 + 10_000);
    expect(store.snapshotReads).toBe(2);
    expect(observed).toEqual(['refresh', 'hit', 'refresh']);
  });

  it('snapshot tidak ada dengan meta segar menjadi NO_ACTIVE_GRANT', async () => {
    expect(await resolver.resolve('client-tanpa-grant', T0)).toEqual({
      kind: 'denied',
      code: 'NO_ACTIVE_GRANT',
      reason: 'no_snapshot',
    });
  });

  it('meta tidak ada atau lebih tua dari 15 menit menjadi 503', async () => {
    store.meta = null;
    expect(await unavailableReason(resolver.resolve(CLIENT_ID, T0))).toBe('meta_missing');
    store.meta = { refreshed_at: new Date(T0 - 15 * 60_000 - 1).toISOString() };
    resolver.invalidate('*');
    expect(await unavailableReason(resolver.resolve(CLIENT_ID, T0))).toBe('meta_stale');
  });

  it('heartbeat berhenti (control plane mati): tetap melayani sampai 15 menit lalu 503 (RS-02)', async () => {
    expect((await resolver.resolve(CLIENT_ID, T0 + 13 * 60_000)).kind).toBe('policy');
    expect(await unavailableReason(resolver.resolve(CLIENT_ID, T0 + 14 * 60_000 + 1))).toBe(
      'meta_stale',
    );
  });

  it('daftar tolak darurat menghasilkan CLIENT_DISABLED dan disegarkan tiap 5 detik', async () => {
    await resolver.resolve(CLIENT_ID, T0);
    store.denylist.add(CLIENT_ID);
    expect((await resolver.resolve(CLIENT_ID, T0 + 4_000)).kind).toBe('policy');
    expect(await resolver.resolve(CLIENT_ID, T0 + 5_000)).toEqual({
      kind: 'denied',
      code: 'CLIENT_DISABLED',
      reason: 'denylisted',
    });
  });

  it('pesan invalidasi menghapus L1 dan memaksa daftar tolak dibaca ulang', async () => {
    await resolver.resolve(CLIENT_ID, T0);
    store.setPolicy(clientPolicy({ generation: 2, grants: [] }));
    store.denylist.add('client-lain');
    resolver.invalidate(CLIENT_ID);
    const lookup = await resolver.resolve(CLIENT_ID, T0 + 1_000);
    expect(lookup.kind === 'policy' && lookup.policy.generation).toBe(2);
    expect(store.globalReads).toBe(2);
  });

  it('Redis gagal: L1 dipakai sampai 30 detik lalu 503 (RS-01)', async () => {
    await resolver.resolve(CLIENT_ID, T0);
    store.failing = true;
    expect((await resolver.resolve(CLIENT_ID, T0 + 20_000)).kind).toBe('policy');
    expect((await resolver.resolve(CLIENT_ID, T0 + 30_000)).kind).toBe('policy');
    expect(observed).toContain('stale_fallback');
    expect(await unavailableReason(resolver.resolve(CLIENT_ID, T0 + 30_001))).toBe(
      'redis_unreachable',
    );
  });

  it('Redis gagal tanpa L1 langsung 503', async () => {
    store.failing = true;
    expect(await unavailableReason(resolver.resolve(CLIENT_ID, T0))).toBe('redis_unreachable');
  });

  it('snapshot rusak atau milik client lain menjadi 503 dan tidak di-cache', async () => {
    store.snapshots.set(CLIENT_ID, '{"rusak":');
    expect(await unavailableReason(resolver.resolve(CLIENT_ID, T0))).toBe('snapshot_invalid');
    store.snapshots.set(CLIENT_ID, JSON.stringify(clientPolicy({ client_id: 'client-lain' })));
    expect(await unavailableReason(resolver.resolve(CLIENT_ID, T0 + 1))).toBe('snapshot_invalid');
    store.setPolicy(clientPolicy());
    expect((await resolver.resolve(CLIENT_ID, T0 + 2)).kind).toBe('policy');
  });

  it('generation lebih kecil tidak menggantikan snapshot yang lebih baru', async () => {
    store.setPolicy(clientPolicy({ generation: 5 }));
    await resolver.resolve(CLIENT_ID, T0);
    store.setPolicy(clientPolicy({ generation: 4 }));
    const lookup = await resolver.resolve(CLIENT_ID, T0 + 10_000);
    expect(lookup.kind === 'policy' && lookup.policy.generation).toBe(5);
  });

  it('pengambilan yang dimulai sebelum invalidasi tidak disimpan ke L1', async () => {
    let release: (value: string | null) => void = () => undefined;
    let started: () => void = () => undefined;
    const readStarted = new Promise<void>((resolve) => (started = resolve));
    const original = store.readSnapshot.bind(store);
    store.readSnapshot = () => {
      started();
      return new Promise<string | null>((resolve) => (release = resolve));
    };
    const pending = resolver.resolve(CLIENT_ID, T0);
    await readStarted;
    resolver.invalidate(CLIENT_ID);
    release(JSON.stringify(clientPolicy({ generation: 1 })));
    await pending;
    store.readSnapshot = original;
    store.setPolicy(clientPolicy({ generation: 2 }));
    const lookup = await resolver.resolve(CLIENT_ID, T0 + 1);
    expect(lookup.kind === 'policy' && lookup.policy.generation).toBe(2);
  });

  it('request serentak berbagi satu pembacaan Redis', async () => {
    await Promise.all([
      resolver.resolve(CLIENT_ID, T0),
      resolver.resolve(CLIENT_ID, T0),
      resolver.resolve(CLIENT_ID, T0),
    ]);
    expect(store.snapshotReads).toBe(1);
    expect(store.globalReads).toBe(1);
  });

  it('invalidasi * mengosongkan semua entri', async () => {
    await resolver.resolve(CLIENT_ID, T0);
    resolver.invalidate('*');
    await resolver.resolve(CLIENT_ID, T0 + 1);
    expect(store.snapshotReads).toBe(2);
  });
});
