import type { FieldDescriptor } from '@apihub/source-descriptor';
import { describe, expect, it } from 'vitest';
import {
  decodeEnum,
  decodeScalar,
  decodeStringArray,
  epochToNaive,
  isCalendarDate,
  isDeclaredNull,
  isoSeconds,
  naiveToEpoch,
  parseFilterValue,
  parseZonedDatetime,
  toSourceValue,
  zoneOffsetMs,
} from '../src/index.js';

function field(overrides: Partial<FieldDescriptor>): FieldDescriptor {
  return {
    source: 'kolom',
    type: 'string',
    classification: 'INTERNAL',
    personal_data: false,
    nullable: false,
    ...overrides,
  };
}

const status = field({
  type: 'enum',
  values: { A: 'active', C: 'on_leave', '1': 'one' },
});
const pg = {
  kind: 'sql',
  dialect: 'postgresql',
  column: 'text',
  timeZone: 'Asia/Jakarta',
} as const;
const my = { kind: 'sql', dialect: 'mysql', column: 'text', timeZone: 'Asia/Jakarta' } as const;

describe('zona waktu', () => {
  it('mengonversi waktu lokal WIB ke UTC dan sebaliknya', () => {
    const epoch = naiveToEpoch('2026-11-30 15:15:00', 'Asia/Jakarta');
    expect(isoSeconds(epoch ?? 0)).toBe('2026-11-30T08:15:00Z');
    expect(epochToNaive(epoch ?? 0, 'Asia/Jakarta')).toBe('2026-11-30 15:15:00');
    expect(zoneOffsetMs(Date.UTC(2026, 0, 1), 'Asia/Jakarta')).toBe(7 * 3_600_000);
  });

  it('menangani zona dengan DST', () => {
    const summer = naiveToEpoch('2026-07-01T12:00:00', 'Europe/Amsterdam');
    const winter = naiveToEpoch('2026-01-01T12:00:00.250', 'Europe/Amsterdam');
    expect(isoSeconds(summer ?? 0)).toBe('2026-07-01T10:00:00Z');
    expect(new Date(winter ?? 0).toISOString()).toBe('2026-01-01T11:00:00.250Z');
  });

  it('menolak tanggal dan jam yang tidak ada', () => {
    expect(naiveToEpoch('0000-00-00 00:00:00', 'Asia/Jakarta')).toBeNull();
    expect(naiveToEpoch('2026-02-30 00:00:00', 'Asia/Jakarta')).toBeNull();
    expect(naiveToEpoch('2026-01-01 24:00:00', 'Asia/Jakarta')).toBeNull();
    expect(naiveToEpoch('bukan waktu', 'Asia/Jakarta')).toBeNull();
    expect(isCalendarDate(2024, 2, 29)).toBe(true);
    expect(isCalendarDate(2025, 2, 29)).toBe(false);
    expect(isCalendarDate(2025, 13, 1)).toBe(false);
  });

  it('mengurai waktu ISO dengan zona eksplisit', () => {
    expect(parseZonedDatetime('2026-11-30T15:15:00+07:00')).toBe(Date.UTC(2026, 10, 30, 8, 15));
    expect(parseZonedDatetime('2026-11-30 08:15:00+07')).toBe(Date.UTC(2026, 10, 30, 1, 15));
    expect(parseZonedDatetime('2026-11-30T08:15:00.5Z')).toBe(
      Date.UTC(2026, 10, 30, 8, 15, 0, 500),
    );
    expect(parseZonedDatetime('2026-11-30T08:15:00-0330')).toBe(Date.UTC(2026, 10, 30, 11, 45));
    expect(parseZonedDatetime('2026-11-30T08:15:00')).toBeNull();
    expect(parseZonedDatetime('2026-11-30T08:15:00+15:00')).toBeNull();
    expect(parseZonedDatetime(`2026-11-30T08:15:00Z${' '.repeat(40)}`)).toBeNull();
  });
});

describe('nilai filter client', () => {
  it('memvalidasi setiap tipe', () => {
    expect(parseFilterValue(field({}), "O'Brien")).toBe("O'Brien");
    expect(parseFilterValue(field({}), 'a\u0000b')).toBeNull();
    expect(parseFilterValue(field({}), 'x'.repeat(129))).toBeNull();
    expect(parseFilterValue(status, 'active')).toBe('active');
    expect(parseFilterValue(status, 'A')).toBeNull();
    expect(parseFilterValue(field({ type: 'integer' }), '2024')).toBe(2024);
    expect(parseFilterValue(field({ type: 'integer' }), '2024 OR 1=1')).toBeNull();
    expect(parseFilterValue(field({ type: 'number' }), '3.25')).toBe(3.25);
    expect(parseFilterValue(field({ type: 'number' }), '1e9')).toBeNull();
    expect(parseFilterValue(field({ type: 'boolean' }), 'true')).toBe('true');
    expect(parseFilterValue(field({ type: 'boolean' }), '1')).toBeNull();
    expect(parseFilterValue(field({ type: 'date' }), '2024-02-29')).toBe('2024-02-29');
    expect(parseFilterValue(field({ type: 'date' }), '2025-02-29')).toBeNull();
    expect(parseFilterValue(field({ type: 'datetime' }), '2026-01-01T07:00:00+07:00')).toBe(
      '2026-01-01T00:00:00Z',
    );
    expect(parseFilterValue(field({ type: 'datetime' }), '2026-01-01T07:00:00')).toBeNull();
    expect(parseFilterValue(field({ type: 'string[]' }), 'TRIN')).toBe('TRIN');
    expect(parseFilterValue(field({ type: 'object[]' }), 'x')).toBeNull();
  });
});

describe('nilai kanonik ke sumber', () => {
  it('menerjemahkan enum balik ke kode sumber', () => {
    expect(toSourceValue(status, 'active', pg)).toBe('A');
    expect(toSourceValue(status, 'one', { ...my, column: 'integer' })).toBe(1);
    expect(toSourceValue(status, 'active', { ...my, column: 'integer' })).toBeUndefined();
    expect(toSourceValue(status, 'tidak_ada', pg)).toBeUndefined();
    expect(toSourceValue(status, 1, pg)).toBeUndefined();
    expect(toSourceValue(status, 'active', { kind: 'http' })).toBe('A');
  });

  it('menyesuaikan boolean, angka, tanggal, dan waktu dengan sumber', () => {
    const bool = field({ type: 'boolean' });
    expect(toSourceValue(bool, 'true', pg)).toBe(true);
    expect(toSourceValue(bool, 'false', my)).toBe(0);
    expect(toSourceValue(bool, 'true', { kind: 'http' })).toBe('true');
    expect(toSourceValue(bool, 'ya', pg)).toBeUndefined();
    const year = field({ type: 'integer' });
    expect(toSourceValue(year, 2024, pg)).toBe(2024);
    expect(toSourceValue(year, 2024, { kind: 'http' })).toBe('2024');
    expect(toSourceValue(year, '2024', pg)).toBeUndefined();
    const date = field({ type: 'date' });
    expect(toSourceValue(date, '2024-01-31', pg)).toBe('2024-01-31');
    expect(toSourceValue(date, '2024-01-32', pg)).toBeUndefined();
    const updated = field({ type: 'datetime' });
    expect(toSourceValue(updated, '2026-01-01T00:00:00Z', my)).toBe('2026-01-01 07:00:00');
    expect(toSourceValue(updated, '2026-01-01T00:00:00Z', { ...pg, column: 'datetime_tz' })).toBe(
      '2026-01-01T00:00:00Z',
    );
    expect(toSourceValue(updated, '2026-01-01T00:00:00Z', { kind: 'http' })).toBe(
      '2026-01-01T00:00:00Z',
    );
    expect(toSourceValue(updated, 'kemarin', pg)).toBeUndefined();
    expect(toSourceValue(updated, 5, pg)).toBeUndefined();
    expect(toSourceValue(field({}), 'TRIN', pg)).toBe('TRIN');
    expect(toSourceValue(field({}), 7, pg)).toBeUndefined();
    expect(toSourceValue(field({ type: 'object[]' }), 'x', { kind: 'http' })).toBeUndefined();
  });
});

describe('nilai sumber ke kanonik', () => {
  it('memvalidasi skalar', () => {
    expect(decodeScalar('string', "Ma'ruf", {})).toEqual({ ok: true, value: "Ma'ruf" });
    expect(decodeScalar('string', 1234, {})).toEqual({ ok: true, value: '1234' });
    expect(decodeScalar('string', 'x'.repeat(10_001), {})).toEqual({ ok: false, reason: 'size' });
    expect(decodeScalar('string', true, {})).toEqual({ ok: false, reason: 'type' });
    expect(decodeScalar('integer', '9007199254740993', {})).toEqual({ ok: false, reason: 'size' });
    expect(decodeScalar('integer', '42', {})).toEqual({ ok: true, value: 42 });
    expect(decodeScalar('integer', 4.5, {})).toEqual({ ok: false, reason: 'type' });
    expect(decodeScalar('integer', 'empat', {})).toEqual({ ok: false, reason: 'type' });
    expect(decodeScalar('number', '3.75', {})).toEqual({ ok: true, value: 3.75 });
    expect(decodeScalar('number', Number.NaN, {})).toEqual({ ok: false, reason: 'type' });
    expect(decodeScalar('number', 'NaN', {})).toEqual({ ok: false, reason: 'type' });
    expect(decodeScalar('boolean', 1, {})).toEqual({ ok: true, value: true });
    expect(decodeScalar('boolean', 'true', {})).toEqual({ ok: false, reason: 'type' });
    expect(decodeScalar('date', '0000-00-00', {})).toEqual({ ok: false, reason: 'format' });
    expect(decodeScalar('date', '2026-01-02', {})).toEqual({ ok: true, value: '2026-01-02' });
  });

  it('mengubah waktu sumber ke UTC menurut jenis kolom', () => {
    const wib = { timeZone: 'Asia/Jakarta', column: 'datetime_naive' } as const;
    expect(decodeScalar('datetime', '2026-11-30 15:15:00', wib)).toEqual({
      ok: true,
      value: '2026-11-30T08:15:00Z',
    });
    expect(
      decodeScalar('datetime', '2026-11-30 15:15:00+07', { ...wib, column: 'datetime_tz' }),
    ).toEqual({ ok: true, value: '2026-11-30T08:15:00Z' });
    expect(
      decodeScalar('datetime', '2026-11-30 15:15:00', { ...wib, column: 'datetime_tz' }),
    ).toEqual({ ok: false, reason: 'format' });
    expect(decodeScalar('datetime', '2026-11-30T15:15:00', {})).toEqual({
      ok: false,
      reason: 'format',
    });
    expect(decodeScalar('datetime', '0000-00-00 00:00:00', wib)).toEqual({
      ok: false,
      reason: 'format',
    });
    expect(decodeScalar('datetime', 1, wib)).toEqual({ ok: false, reason: 'type' });
    expect(decodeScalar('datetime', 'x'.repeat(41), wib)).toEqual({ ok: false, reason: 'format' });
  });

  it('menolak kode enum tak terdaftar dan kunci prototipe', () => {
    expect(decodeEnum(status, 'A')).toEqual({ ok: true, value: 'active' });
    expect(decodeEnum(status, 1)).toEqual({ ok: true, value: 'one' });
    expect(decodeEnum(status, 'X')).toEqual({ ok: false, reason: 'enum' });
    expect(decodeEnum(status, 'constructor')).toEqual({ ok: false, reason: 'enum' });
    expect(decodeEnum(status, null)).toEqual({ ok: false, reason: 'type' });
  });

  it('mengenali null_values dan larik string', () => {
    const graduated = field({ type: 'date', nullable: true, null_values: ['0000-00-00'] });
    expect(isDeclaredNull(graduated, '0000-00-00')).toBe(true);
    expect(isDeclaredNull(graduated, '2024-01-01')).toBe(false);
    expect(isDeclaredNull(field({}), '0000-00-00')).toBe(false);
    expect(isDeclaredNull(graduated, { x: 1 })).toBe(false);
    expect(decodeStringArray(['a', 'b'])).toEqual({ ok: true, value: ['a', 'b'] });
    expect(decodeStringArray(['a', 1])).toEqual({ ok: false, reason: 'type' });
    expect(decodeStringArray('a')).toEqual({ ok: false, reason: 'type' });
    expect(decodeStringArray(Array.from({ length: 501 }, () => 'a'))).toEqual({
      ok: false,
      reason: 'size',
    });
  });
});
