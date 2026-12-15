/**
 * Konversi waktu lokal tanpa zona (DATETIME MySQL, `timestamp` PostgreSQL) dari dan ke UTC memakai
 * zona IANA deskriptor koneksi. Tanpa pustaka: offset dihitung dari `Intl.DateTimeFormat`.
 */

const NAIVE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let cached = formatters.get(timeZone);
  if (!cached) {
    cached = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, cached);
  }
  return cached;
}

/** Komponen waktu dinding di zona `timeZone` untuk instan `epochMs`. */
function wallClock(epochMs: number, timeZone: string): Record<string, number> {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(epochMs))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  return parts;
}

/** Selisih (ms) waktu dinding zona terhadap UTC pada instan `epochMs`. */
export function zoneOffsetMs(epochMs: number, timeZone: string): number {
  const wall = wallClock(epochMs, timeZone);
  const asUtc = Date.UTC(
    wall['year'] ?? 1970,
    (wall['month'] ?? 1) - 1,
    wall['day'] ?? 1,
    wall['hour'] ?? 0,
    wall['minute'] ?? 0,
    wall['second'] ?? 0,
  );
  // formatToParts hanya sampai detik: bandingkan dengan instan yang dibulatkan ke detik.
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/** Tanggal kalender sungguhan: menolak `0000-00-00`, `2025-02-30`, dan bulan 13. */
export function isCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Waktu lokal tanpa zona di `timeZone` menjadi epoch ms, atau `null` bila teks tidak sah. Dua kali
 * iterasi offset menangani pergantian DST; waktu yang tidak ada (celah DST) bergeser maju.
 */
export function naiveToEpoch(text: string, timeZone: string): number | null {
  const match = NAIVE_PATTERN.exec(text);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (!isCalendarDate(year, month, day) || hour > 23 || minute > 59 || second > 59) return null;
  const fraction = match[7] ? Math.floor(Number(`0.${match[7]}`) * 1000) : 0;
  const wallAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, fraction);
  let epoch = wallAsUtc - zoneOffsetMs(wallAsUtc, timeZone);
  epoch = wallAsUtc - zoneOffsetMs(epoch, timeZone);
  return epoch;
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** Epoch ms menjadi teks waktu lokal `YYYY-MM-DD HH:MM:SS` di `timeZone` (parameter kueri SQL). */
export function epochToNaive(epochMs: number, timeZone: string): string {
  const wall = wallClock(epochMs, timeZone);
  return `${pad(wall['year'] ?? 0, 4)}-${pad(wall['month'] ?? 0)}-${pad(wall['day'] ?? 0)} ${pad(
    wall['hour'] ?? 0,
  )}:${pad(wall['minute'] ?? 0)}:${pad(wall['second'] ?? 0)}`;
}

/** Format keluaran API untuk datetime: UTC presisi detik berakhiran `Z`, sama dengan API-01. */
export function isoSeconds(epochMs: number): string {
  return new Date(Math.floor(epochMs / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}
