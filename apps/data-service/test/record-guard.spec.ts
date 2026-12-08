import { describe, expect, it } from 'vitest';
import { RecordGuard } from '../src/guard/record-guard.js';
import { MemorySecurityEvents } from './support.js';

describe('RecordGuard (ADR-013 lapis kedua)', () => {
  it('membuang record di luar batas, melaporkan, dan memproyeksikan field', () => {
    const events = new MemorySecurityEvents();
    const dropped: number[] = [];
    const guard = new RecordGuard(events, (_resource, count) => dropped.push(count));
    const result = guard.apply(
      [
        { publication_id: 'pub_a', organization_ids: ['TRIN'], title: 'A', doi: 'x' },
        { publication_id: 'pub_b', organization_ids: ['TMS'], title: 'B', doi: 'y' },
        { publication_id: 'pub_c', organization_ids: ['TMS', 'TRIN'], title: 'C', doi: 'z' },
      ],
      [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
      ['publication_id', 'title'],
      { clientId: 'client-a', resource: 'publications', requestId: 'req-1' },
    );
    expect(result).toEqual([
      { publication_id: 'pub_a', title: 'A' },
      { publication_id: 'pub_c', title: 'C' },
    ]);
    expect(dropped).toEqual([1]);
    expect(events.events).toEqual([
      expect.objectContaining({
        type: 'row_limit_violation',
        client_id: 'client-a',
        dropped: 1,
        request_id: 'req-1',
      }),
    ]);
  });

  it('tanpa pelanggaran tidak ada event', () => {
    const events = new MemorySecurityEvents();
    const guard = new RecordGuard(events, () => undefined);
    expect(
      guard.apply([{ title: 'A' }], [], ['title'], {
        clientId: 'c',
        resource: 'publications',
        requestId: 'r',
      }),
    ).toEqual([{ title: 'A' }]);
    expect(events.events).toHaveLength(0);
  });
});
