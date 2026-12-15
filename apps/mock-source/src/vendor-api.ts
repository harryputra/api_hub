import { createHash, timingSafeEqual } from 'node:crypto';
import type { SourceAuthor, SourcePublication, SourcePublicationType } from './dataset.js';

/*
 * REST gaya vendor untuk pilot ADR-015 strategi S2 (`infra/pilot/descriptors/resources/
 * publications.s2.yaml`). Konvensinya sengaja berbeda dari mode internal (`source-query.ts`):
 * pagination nomor halaman, nama field berbahasa Indonesia, kode jenis huruf kecil, dan waktu
 * lokal WIB, agar mesin HTTP deklaratif Data Service diuji terhadap kebiasaan pihak ketiga.
 */

/** Parameter kueri yang dipahami vendor; selain ini ditolak seperti API vendor yang ketat. */
export const VENDOR_QUERY_PARAMETERS = [
  'halaman',
  'per_halaman',
  'unit',
  'tahun',
  'tahun_dari',
  'tahun_sampai',
  'jenis',
  'diubah_sejak',
] as const;

export const VENDOR_DEFAULT_PAGE_SIZE = 20;
export const VENDOR_MAX_PAGE_SIZE = 100;
/** 100.000 halaman × 100 record jauh di atas ukuran dataset; batas ini hanya mencegah angka liar. */
export const VENDOR_MAX_PAGE = 100_000;

export const VENDOR_PUBLICATION_TYPES = [
  'artikel_jurnal',
  'prosiding',
  'buku',
  'bab_buku',
  'paten',
  'lainnya',
] as const;
export type VendorPublicationType = (typeof VENDOR_PUBLICATION_TYPES)[number];

const VENDOR_TYPE_OF: Readonly<Record<SourcePublicationType, VendorPublicationType>> = {
  JOURNAL: 'artikel_jurnal',
  PROCEEDING: 'prosiding',
  BOOK: 'buku',
  BOOK_CHAPTER: 'bab_buku',
  PATENT: 'paten',
  OTHER: 'lainnya',
};

export interface VendorQuery {
  readonly page: number;
  readonly pageSize: number;
  readonly units?: ReadonlySet<string>;
  readonly year?: number;
  readonly yearFrom?: number;
  readonly yearTo?: number;
  readonly types?: ReadonlySet<VendorPublicationType>;
  /** Epoch milidetik; publikasi dengan `updated_at` sama atau sesudahnya. */
  readonly changedSince?: number;
}

export interface VendorAuthor {
  readonly nama: string;
  /** NIDN dosen Polman; `null` untuk penulis dari luar Polman. */
  readonly nidn: string | null;
  readonly internal: boolean;
}

export interface VendorPublication {
  readonly id_publikasi: string;
  readonly judul: string;
  readonly jenis: VendorPublicationType;
  readonly tahun: number;
  readonly nama_terbitan: string | null;
  readonly doi: string | null;
  readonly tautan: string | null;
  readonly pengindeks: readonly string[];
  readonly penulis: readonly VendorAuthor[];
  readonly unit: readonly string[];
  /** Waktu lokal WIB dengan offset eksplisit (`+07:00`), bukan UTC: kebiasaan vendor. */
  readonly diubah_pada: string;
}

export interface VendorPage {
  readonly data: readonly VendorPublication[];
  readonly halaman: number;
  readonly per_halaman: number;
  readonly total_data: number;
  readonly total_halaman: number;
}

export class VendorQueryError extends Error {
  constructor(
    readonly parameter: string,
    message: string,
  ) {
    super(message);
    this.name = 'VendorQueryError';
  }
}

const MAX_VALUE_LENGTH = 512;
const MAX_UNITS = 100;
const UNIT_PATTERN = /^[A-Z0-9_-]{2,32}$/;
const YEAR_PATTERN = /^\d{4}$/;
const PAGE_PATTERN = /^\d{1,6}$/;
const PAGE_SIZE_PATTERN = /^\d{1,3}$/;
/** ISO 8601 lengkap dengan zona: `Z` atau offset `±hh:mm`; waktu tanpa zona ambigu, jadi ditolak. */
const DATE_TIME_PATTERN =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const LECTURER_ID_PATTERN = /^SYN-L(\d{1,8})$/;
const WIB_OFFSET_MS = 7 * 3_600_000;

function single(raw: Readonly<Record<string, unknown>>, name: string): string | undefined {
  const value = raw[name];
  if (value === undefined) return undefined;
  if (Array.isArray(value)) {
    throw new VendorQueryError(name, `Parameter ${name} tidak boleh diulang.`);
  }
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_VALUE_LENGTH) {
    throw new VendorQueryError(name, `Parameter ${name} tidak valid.`);
  }
  return value;
}

function boundedInt(
  name: string,
  value: string,
  pattern: RegExp,
  min: number,
  max: number,
): number {
  const parsed = pattern.test(value) ? Number(value) : Number.NaN;
  if (!(parsed >= min && parsed <= max)) {
    throw new VendorQueryError(
      name,
      `Parameter ${name} harus bilangan bulat ${min} sampai ${max}.`,
    );
  }
  return parsed;
}

function year(name: string, value: string): number {
  if (!YEAR_PATTERN.test(value)) throw new VendorQueryError(name, `Parameter ${name} harus tahun.`);
  return Number(value);
}

function isVendorType(value: string): value is VendorPublicationType {
  return (VENDOR_PUBLICATION_TYPES as readonly string[]).includes(value);
}

function dateTime(name: string, value: string): number {
  const match = DATE_TIME_PATTERN.exec(value);
  const epoch = Date.parse(value);
  // V8 menggulirkan 30 Februari menjadi 2 Maret; vendor yang ketat menolak tanggal mustahil.
  const month = Number(match?.[2]) - 1;
  const calendar = new Date(Date.UTC(Number(match?.[1]), month, Number(match?.[3])));
  if (!match || Number.isNaN(epoch) || calendar.getUTCMonth() !== month) {
    throw new VendorQueryError(name, `Parameter ${name} harus waktu ISO 8601 dengan zona.`);
  }
  return epoch;
}

export function parseVendorQuery(raw: Readonly<Record<string, unknown>>): VendorQuery {
  const allowed = new Set<string>(VENDOR_QUERY_PARAMETERS);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) throw new VendorQueryError(key.slice(0, 64), 'Parameter tidak dikenal.');
  }
  const page = single(raw, 'halaman');
  const pageSize = single(raw, 'per_halaman');
  const units = single(raw, 'unit');
  const yearEq = single(raw, 'tahun');
  const yearFrom = single(raw, 'tahun_dari');
  const yearTo = single(raw, 'tahun_sampai');
  const types = single(raw, 'jenis');
  const changedSince = single(raw, 'diubah_sejak');

  const query: {
    -readonly [K in keyof VendorQuery]: VendorQuery[K];
  } = {
    page: page === undefined ? 1 : boundedInt('halaman', page, PAGE_PATTERN, 1, VENDOR_MAX_PAGE),
    pageSize:
      pageSize === undefined
        ? VENDOR_DEFAULT_PAGE_SIZE
        : boundedInt('per_halaman', pageSize, PAGE_SIZE_PATTERN, 1, VENDOR_MAX_PAGE_SIZE),
  };
  if (units !== undefined) {
    const codes = units.split(',');
    if (codes.length > MAX_UNITS || !codes.every((code) => UNIT_PATTERN.test(code))) {
      throw new VendorQueryError('unit', 'Parameter unit tidak valid.');
    }
    query.units = new Set(codes);
  }
  if (yearEq !== undefined) query.year = year('tahun', yearEq);
  if (yearFrom !== undefined) query.yearFrom = year('tahun_dari', yearFrom);
  if (yearTo !== undefined) query.yearTo = year('tahun_sampai', yearTo);
  if (types !== undefined) {
    // Satu kode (`eq`) dan daftar koma (`in`) memakai parameter yang sama, sesuai deskriptor S2.
    const codes = types.split(',');
    if (!codes.every(isVendorType)) {
      throw new VendorQueryError('jenis', 'Parameter jenis tidak dikenal.');
    }
    query.types = new Set(codes);
  }
  if (changedSince !== undefined) query.changedSince = dateTime('diubah_sejak', changedSince);
  return query;
}

function matches(publication: SourcePublication, query: VendorQuery): boolean {
  if (query.units && !publication.units.some((unit) => query.units?.has(unit))) return false;
  if (query.year !== undefined && publication.year !== query.year) return false;
  if (query.yearFrom !== undefined && publication.year < query.yearFrom) return false;
  if (query.yearTo !== undefined && publication.year > query.yearTo) return false;
  if (query.types && !query.types.has(VENDOR_TYPE_OF[publication.type])) return false;
  if (query.changedSince !== undefined && Date.parse(publication.updated_at) < query.changedSince) {
    return false;
  }
  return true;
}

/** NIDN sintetis yang sama dengan simpeg-mock (`'99' || lpad(n, 8, '0')`) agar data bisa digabung. */
export function lecturerNidn(lecturerId: string): string {
  const index = LECTURER_ID_PATTERN.exec(lecturerId)?.[1];
  if (index === undefined) throw new Error(`ID dosen sintetis tidak dikenal: ${lecturerId}.`);
  return `99${index.padStart(8, '0')}`;
}

/** `2026-11-30T08:15:00Z` menjadi `2026-11-30T15:15:00+07:00`; WIB tanpa musim panas. */
export function toWibDateTime(isoUtc: string): string {
  const shifted = new Date(Date.parse(isoUtc) + WIB_OFFSET_MS).toISOString();
  return `${shifted.slice(0, 19)}+07:00`;
}

function toVendorAuthor(author: SourceAuthor): VendorAuthor {
  return author.lecturer_id === null
    ? { nama: author.name, nidn: null, internal: false }
    : { nama: author.name, nidn: lecturerNidn(author.lecturer_id), internal: true };
}

export function toVendorPublication(publication: SourcePublication): VendorPublication {
  return {
    id_publikasi: publication.id,
    judul: publication.title,
    jenis: VENDOR_TYPE_OF[publication.type],
    tahun: publication.year,
    nama_terbitan: publication.venue,
    doi: publication.doi,
    tautan: publication.url,
    pengindeks: publication.indexing,
    penulis: publication.authors.map(toVendorAuthor),
    unit: publication.units,
    diubah_pada: toWibDateTime(publication.updated_at),
  };
}

/**
 * Halaman bernomor atas hasil yang sudah difilter. Urutan mengikuti dataset (ID menaik), jadi
 * halaman stabil selama data tidak berubah; halaman di luar jangkauan berisi `data` kosong.
 */
export function queryVendor(
  publications: readonly SourcePublication[],
  query: VendorQuery,
): VendorPage {
  const matched = publications.filter((publication) => matches(publication, query));
  const start = (query.page - 1) * query.pageSize;
  return {
    data: matched.slice(start, start + query.pageSize).map(toVendorPublication),
    halaman: query.page,
    per_halaman: query.pageSize,
    total_data: matched.length,
    total_halaman: Math.ceil(matched.length / query.pageSize),
  };
}

/**
 * Membandingkan kunci API dalam waktu konstan. Keduanya di-hash SHA-256 lebih dulu:
 * `timingSafeEqual` mensyaratkan panjang sama, dan menolak lebih awal saat panjang berbeda
 * akan membocorkan panjang kunci lewat waktu respons.
 */
export function apiKeyMatches(provided: string | undefined, expected: string): boolean {
  if (provided === undefined) return false;
  const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

export type Clock = () => number;

/**
 * Token bucket satu proses: kapasitas = laju, terisi ulang `refillPerSecond` token per detik.
 * Satu bucket untuk semua klien karena vendor membatasi per kunci API dan pilot hanya punya satu.
 */
export class TokenBucket {
  private tokens: number;
  private updatedAt: number;

  constructor(
    private readonly capacity: number,
    private readonly refillPerSecond: number,
    private readonly clock: Clock,
  ) {
    this.tokens = capacity;
    this.updatedAt = clock();
  }

  tryTake(): boolean {
    const now = this.clock();
    // Jam mundur (mis. jam uji diatur ulang) tidak boleh mengurangi token.
    const elapsedMs = Math.max(0, now - this.updatedAt);
    this.tokens = Math.min(this.capacity, this.tokens + (elapsedMs * this.refillPerSecond) / 1000);
    this.updatedAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export interface LatencySettings {
  readonly minMs: number;
  readonly maxMs: number;
  /** Peluang (0–100) satu request mendapat lonjakan tambahan. */
  readonly spikePercent: number;
}

export const LATENCY_SPIKE_MIN_MS = 1000;
export const LATENCY_SPIKE_MAX_MS = 2500;

/**
 * Latensi tidak stabil: dasar acak dalam [min, max] ditambah lonjakan 1–2,5 detik sesekali.
 * Dengan bawaan (400 ms + 2.500 ms) tetap di bawah `timeout_ms: 3000` koneksi vendor, sehingga
 * lonjakan menguji kesabaran klien, bukan memicu timeout di setiap uji.
 */
export function pickLatency(random: () => number, settings: LatencySettings): number {
  const base = settings.minMs + Math.floor(random() * (settings.maxMs - settings.minMs + 1));
  if (random() * 100 >= settings.spikePercent) return base;
  const spikeRange = LATENCY_SPIKE_MAX_MS - LATENCY_SPIKE_MIN_MS + 1;
  return base + LATENCY_SPIKE_MIN_MS + Math.floor(random() * spikeRange);
}
