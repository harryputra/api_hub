import { describe, expect, it } from 'vitest';
import { policyKey, rateDayKey, rateMinuteKey } from '../src/index.js';

describe('kunci Redis', () => {
  it('mengikuti struktur SDD §6.5', () => {
    expect(policyKey('app-production')).toBe('apihub:policy:v1:client:app-production');
    expect(rateMinuteKey('app-production', 29_401_234)).toBe('apihub:rl:app-production:m:29401234');
    expect(rateDayKey('app-production', '20261208')).toBe('apihub:rl:app-production:d:20261208');
  });
});
