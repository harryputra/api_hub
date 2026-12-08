import { POLICY_DENYLIST_KEY, POLICY_META_KEY, policyKey } from '@apihub/policy';
import type { Redis } from 'ioredis';
import type { PolicyGlobalState, PolicyStore } from './policy-resolver.js';

/** Pembaca kunci kebijakan; pengguna Redis `ds` hanya punya hak baca atas kunci ini (SDD §6.5). */
export class RedisPolicyStore implements PolicyStore {
  constructor(private readonly redis: Redis) {}

  async readGlobal(): Promise<PolicyGlobalState> {
    const results = await this.redis
      .pipeline()
      .hgetall(POLICY_META_KEY)
      .smembers(POLICY_DENYLIST_KEY)
      .exec();
    if (!results) throw new Error('Pipeline Redis dibatalkan.');
    const [metaResult, denylistResult] = results;
    if (!metaResult || metaResult[0]) throw metaResult?.[0] ?? new Error('Hasil meta kosong.');
    if (!denylistResult || denylistResult[0])
      throw denylistResult?.[0] ?? new Error('Hasil denylist kosong.');
    const meta = metaResult[1] as Record<string, string>;
    const denylist = denylistResult[1] as string[];
    return { meta: Object.keys(meta).length > 0 ? meta : null, denylist: new Set(denylist) };
  }

  readSnapshot(clientId: string): Promise<string | null> {
    return this.redis.get(policyKey(clientId));
  }
}
