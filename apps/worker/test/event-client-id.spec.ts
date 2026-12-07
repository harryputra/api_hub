import { describe, expect, it } from 'vitest';
import { eventClientId, UnprocessableEventError } from '../src/outbox/outbox-relay.js';

describe('eventClientId', () => {
  it('membaca client_id dari semua tipe event R0', () => {
    for (const eventType of [
      'grant.created',
      'grant.status_changed',
      'credential.status_changed',
      'credential.rotation_requested',
    ]) {
      expect(
        eventClientId({ eventType, payload: { client_id: 'dashboard-kinerja-dosen-sandbox' } }),
      ).toBe('dashboard-kinerja-dosen-sandbox');
    }
  });

  it('client_id null atau tidak ada: tidak ada yang diterbitkan', () => {
    expect(eventClientId({ eventType: 'grant.created', payload: { client_id: null } })).toBeNull();
    expect(eventClientId({ eventType: 'grant.created', payload: {} })).toBeNull();
  });

  it.each([
    ['tipe tidak dikenal', { eventType: 'grant.renamed', payload: { client_id: 'a-b' } }],
    ['payload bukan objek', { eventType: 'grant.created', payload: ['a'] }],
    ['payload null', { eventType: 'grant.created', payload: null }],
    ['client_id bukan string', { eventType: 'grant.created', payload: { client_id: 42 } }],
    ['client_id kosong', { eventType: 'grant.created', payload: { client_id: '' } }],
    [
      'client_id terlalu panjang',
      { eventType: 'grant.created', payload: { client_id: 'x'.repeat(256) } },
    ],
  ])('%s: galat permanen', (_name, event) => {
    expect(() => eventClientId(event)).toThrow(UnprocessableEventError);
  });
});
