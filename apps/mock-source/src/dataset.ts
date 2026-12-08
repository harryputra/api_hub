import { SYNTHETIC_ORGANIZATION_UNITS } from '@apihub/contracts';

/**
 * Format record sistem sumber tiruan. Sengaja berbeda dari skema kanonik API HUB (kode jenis
 * huruf besar, nama field lain, ID alami) agar adapter Publication benar-benar memetakan data,
 * seperti nanti terhadap sistem sumber asli [TBD-01].
 */
export const SOURCE_PUBLICATION_TYPES = [
  'JOURNAL',
  'PROCEEDING',
  'BOOK',
  'BOOK_CHAPTER',
  'PATENT',
  'OTHER',
] as const;
export type SourcePublicationType = (typeof SOURCE_PUBLICATION_TYPES)[number];

export interface SourceAuthor {
  readonly name: string;
  /** ID alami dosen di sistem sumber; `null` untuk penulis dari luar Polman. */
  readonly lecturer_id: string | null;
}

export interface SourcePublication {
  readonly id: string;
  readonly title: string;
  readonly type: SourcePublicationType;
  readonly year: number;
  readonly venue: string | null;
  readonly doi: string | null;
  readonly url: string | null;
  readonly indexing: readonly string[];
  readonly authors: readonly SourceAuthor[];
  readonly units: readonly string[];
  readonly updated_at: string;
}

export interface SourceLecturer {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
}

export interface Dataset {
  readonly lecturers: readonly SourceLecturer[];
  /** Terurut menaik berdasarkan `id`, kunci urut alami sumber. */
  readonly publications: readonly SourcePublication[];
}

export const DATASET_SIZE = { publications: 5_000, lecturers: 400 } as const;

/** Batas atas `updated_at` tetap agar data sama di setiap run, tidak bergantung jam sistem. */
const UPDATED_UNTIL = Date.UTC(2026, 10, 30);
const FIRST_YEAR = 2015;
const LAST_YEAR = 2026;

const FIRST_NAMES = [
  'Adi',
  'Agus',
  'Andi',
  'Asep',
  'Bambang',
  'Budi',
  'Cecep',
  'Dedi',
  'Dewi',
  'Dian',
  'Eka',
  'Endang',
  'Fajar',
  'Fitri',
  'Gilang',
  'Hadi',
  'Hendra',
  'Iwan',
  'Joko',
  'Kurnia',
  'Lina',
  'Maya',
  'Nanang',
  'Nur',
  'Putri',
  'Rahmat',
  'Rina',
  'Rudi',
  'Sari',
  'Siti',
  'Taufik',
  'Tri',
  'Ujang',
  'Wawan',
  'Yanti',
  'Yusuf',
] as const;
const LAST_NAMES = [
  'Saputra',
  'Pratama',
  'Hidayat',
  'Nugraha',
  'Permana',
  'Gunawan',
  'Kusuma',
  'Setiawan',
  'Wijaya',
  'Rahman',
  'Firmansyah',
  'Suryadi',
  'Hakim',
  'Ramadhan',
  'Lestari',
  'Purnama',
  'Santoso',
  'Wibowo',
  'Sukmana',
  'Hermawan',
] as const;
const TITLE_PREFIXES = [
  'Analisis',
  'Optimasi',
  'Perancangan',
  'Pengembangan',
  'Evaluasi',
  'Studi Eksperimental',
  'Simulasi',
  'Implementasi',
  'Karakterisasi',
  'Pemodelan',
] as const;
const TITLE_SUBJECTS = [
  'Parameter Pemesinan CNC',
  'Sistem Kendali PID',
  'Material Komposit Serat Alam',
  'Proses Pengecoran Aluminium',
  'Jig dan Fixture',
  'Robot Lengan 5-DOF',
  'Sistem Manufaktur Fleksibel',
  'Sambungan Las MIG',
  'Perawatan Prediktif Mesin',
  'Sistem Informasi Produksi',
  'Panel Surya Fotovoltaik',
  'Getaran Poros Rotor',
  'Cetakan Injeksi Plastik',
  'Kekasaran Permukaan Ra ≤ 0,8 µm',
  'Rantai Pasok Komponen Otomotif',
] as const;
const TITLE_SUFFIXES = [
  'untuk Industri Kecil Menengah',
  'Berbasis IoT',
  'dengan Metode Taguchi',
  'Menggunakan Metode Elemen Hingga',
  'pada Bengkel Pendidikan',
  'Berbasis Machine Learning',
  'untuk Komponen Otomotif',
  '– Studi Kasus di Bandung',
  'dengan Pendekatan Lean Manufacturing',
  '',
] as const;
const JOURNALS = [
  'Jurnal Teknik Mesin Terapan',
  'Jurnal Rekayasa Manufaktur',
  'Jurnal Otomasi dan Instrumentasi',
  'Journal of Applied Mechanical Engineering',
  'Jurnal Teknologi Industri Vokasi',
] as const;
const CONFERENCES = [
  'Prosiding Seminar Nasional Teknik Mesin',
  'International Conference on Applied Engineering',
  'Seminar Nasional Inovasi Vokasi',
] as const;
const PUBLISHERS = ['Penerbit Vokasi Press', 'Penerbit Ilmu Terapan'] as const;
const JOURNAL_INDEXING = [
  'SINTA-1',
  'SINTA-2',
  'SINTA-3',
  'SINTA-4',
  'SINTA-5',
  'SINTA-6',
  'Scopus-Q1',
  'Scopus-Q2',
  'Scopus-Q3',
  'Scopus-Q4',
  'DOAJ',
  'Garuda',
] as const;
const CONFERENCE_INDEXING = ['Scopus', 'IEEE Xplore', 'Garuda'] as const;

/** mulberry32: PRNG kecil berbenih; cukup untuk data uji, bukan untuk kriptografi. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

class Picker {
  constructor(private readonly random: () => number) {}

  chance(probability: number): boolean {
    return this.random() < probability;
  }

  int(min: number, max: number): number {
    return min + Math.floor(this.random() * (max - min + 1));
  }

  one<T>(items: readonly T[]): T {
    const item = items[Math.floor(this.random() * items.length)];
    if (item === undefined) throw new Error('Daftar pilihan kosong.');
    return item;
  }

  some<T>(items: readonly T[], count: number): T[] {
    const pool = [...items];
    const chosen: T[] = [];
    while (chosen.length < count && pool.length > 0) {
      const [item] = pool.splice(Math.floor(this.random() * pool.length), 1);
      if (item !== undefined) chosen.push(item);
    }
    return chosen;
  }
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function isoSeconds(epochMs: number): string {
  return new Date(Math.floor(epochMs / 1000) * 1000).toISOString().replace('.000Z', 'Z');
}

function pickType(pick: Picker): SourcePublicationType {
  const roll = pick.int(1, 100);
  if (roll <= 45) return 'JOURNAL';
  if (roll <= 75) return 'PROCEEDING';
  if (roll <= 80) return 'BOOK';
  if (roll <= 87) return 'BOOK_CHAPTER';
  if (roll <= 92) return 'PATENT';
  return 'OTHER';
}

function pickYear(pick: Picker): number {
  // Condong ke tahun terbaru seperti sebaran publikasi sesungguhnya.
  const offset = Math.floor((pick.int(0, 99) / 100) ** 2 * (LAST_YEAR - FIRST_YEAR + 1));
  return LAST_YEAR - offset;
}

function venueFor(pick: Picker, type: SourcePublicationType): string | null {
  if (pick.chance(0.08)) return null;
  switch (type) {
    case 'JOURNAL':
      return pick.one(JOURNALS);
    case 'PROCEEDING':
      return pick.one(CONFERENCES);
    case 'BOOK':
    case 'BOOK_CHAPTER':
      return pick.one(PUBLISHERS);
    case 'PATENT':
      return 'Direktorat Jenderal Kekayaan Intelektual';
    case 'OTHER':
      return null;
  }
}

function indexingFor(pick: Picker, type: SourcePublicationType): string[] {
  if (type === 'JOURNAL') return pick.some(JOURNAL_INDEXING, pick.int(0, 3));
  if (type === 'PROCEEDING') return pick.some(CONFERENCE_INDEXING, pick.int(0, 2));
  return [];
}

function createLecturers(pick: Picker): SourceLecturer[] {
  const units = SYNTHETIC_ORGANIZATION_UNITS.map((unit) => unit.code);
  return Array.from({ length: DATASET_SIZE.lecturers }, (_, index) => ({
    id: `SYN-L${pad(index + 1, 4)}`,
    name: `${pick.one(FIRST_NAMES)} ${pick.one(LAST_NAMES)}`,
    unit: units[index % units.length] ?? 'TRIN',
  }));
}

function authorsFor(pick: Picker, lecturers: readonly SourceLecturer[]): SourceAuthor[] {
  // Kasus tepi: sebagian kecil publikasi berpenulis sangat banyak.
  const internalCount = pick.chance(0.02) ? pick.int(8, 12) : pick.int(1, 4);
  const internal = pick.some(lecturers, internalCount).map((lecturer) => ({
    name: lecturer.name,
    lecturer_id: lecturer.id,
  }));
  if (!pick.chance(0.15)) return internal;
  const external = Array.from({ length: pick.int(1, 3) }, () => ({
    name: `${pick.one(FIRST_NAMES).charAt(0)}. ${pick.one(LAST_NAMES)}`,
    lecturer_id: null,
  }));
  return [...internal, ...external];
}

/**
 * Membangkitkan data sintetis berbenih tetap (SDD §12.3): 5.000 publikasi dari 12 unit dan 400
 * dosen, termasuk penulis luar, publikasi lintas unit, dan field kosong. Benih sama, hasil sama.
 */
export function generateDataset(seed: number): Dataset {
  const pick = new Picker(createRandom(seed));
  const lecturers = createLecturers(pick);
  const unitOf = new Map(lecturers.map((lecturer) => [lecturer.id, lecturer.unit]));
  const publications: SourcePublication[] = [];
  for (let index = 1; index <= DATASET_SIZE.publications; index += 1) {
    const id = `P${pad(index, 6)}`;
    const type = pickType(pick);
    const year = pickYear(pick);
    const authors = authorsFor(pick, lecturers);
    const units = [
      ...new Set(
        authors.flatMap((author) => {
          const unit = author.lecturer_id ? unitOf.get(author.lecturer_id) : undefined;
          return unit ? [unit] : [];
        }),
      ),
    ].sort();
    const suffix = pick.one(TITLE_SUFFIXES);
    const yearStart = Date.UTC(year, 0, 1);
    publications.push({
      id,
      title: `${pick.one(TITLE_PREFIXES)} ${pick.one(TITLE_SUBJECTS)}${suffix ? ` ${suffix}` : ''}`,
      type,
      year,
      venue: venueFor(pick, type),
      doi: type === 'JOURNAL' && pick.chance(0.7) ? `10.5555/syn.${year}.${index}` : null,
      url: pick.chance(0.8) ? `https://example.org/publikasi/${id}` : null,
      indexing: indexingFor(pick, type),
      authors,
      units,
      updated_at: isoSeconds(
        yearStart + (pick.int(0, 1_000_000) / 1_000_000) * (UPDATED_UNTIL - yearStart),
      ),
    });
  }
  return { lecturers, publications };
}
