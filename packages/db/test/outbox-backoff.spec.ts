import { describe, expect, it } from 'vitest';
import { computeBackoffMs, DEFAULT_OUTBOX_BACKOFF, isOutboxEventType } from '../src/outbox.js';

describe('backoff outbox', () => {
  it('tumbuh eksponensial dengan separuh tunda tetap', () => {
    expect(computeBackoffMs(1, DEFAULT_OUTBOX_BACKOFF, () => 0)).toBe(500);
    expect(computeBackoffMs(1, DEFAULT_OUTBOX_BACKOFF, () => 1)).toBe(1_000);
    expect(computeBackoffMs(4, DEFAULT_OUTBOX_BACKOFF, () => 0)).toBe(4_000);
    expect(computeBackoffMs(4, DEFAULT_OUTBOX_BACKOFF, () => 1)).toBe(8_000);
  });

  it('dibatasi maxDelayMs', () => {
    expect(computeBackoffMs(30, DEFAULT_OUTBOX_BACKOFF, () => 1)).toBe(
      DEFAULT_OUTBOX_BACKOFF.maxDelayMs,
    );
  });

  it('percobaan 0 diperlakukan seperti percobaan pertama', () => {
    expect(computeBackoffMs(0, DEFAULT_OUTBOX_BACKOFF, () => 1)).toBe(1_000);
  });

  it('mengenali tipe event R0', () => {
    expect(isOutboxEventType('grant.created')).toBe(true);
    expect(isOutboxEventType('grant.status_changed')).toBe(true);
    expect(isOutboxEventType('notification.email')).toBe(false);
  });
});
