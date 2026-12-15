-- simpeg-mock: tiruan sistem kepegawaian dengan skema rapi (pembanding kondisi terbaik, rencana
-- pilot §4): foreign key, index, timestamptz, dan view integrasi apihub.v_dosen sejak awal.
-- Kolom sensitif (NIK, alamat, nomor HP, tanggal lahir) tetap ada di tabel pegawai.
-- Semua data sintetis dan deterministik (diturunkan dari nomor urut n). Identifier berawalan 99
-- (NIP, NIDN, NIK) agar tidak pernah sama dengan identifier nyata.

CREATE SCHEMA kepegawaian;

CREATE TABLE kepegawaian.unit_kerja (
  id_unit integer PRIMARY KEY,
  kode varchar(10) NOT NULL UNIQUE,
  nama varchar(100) NOT NULL
);

CREATE TABLE kepegawaian.jabatan_fungsional (
  kode varchar(4) PRIMARY KEY,
  nama varchar(50) NOT NULL,
  urutan smallint NOT NULL
);

CREATE TABLE kepegawaian.pegawai (
  id_pegawai integer PRIMARY KEY,
  nip char(18) NOT NULL UNIQUE,
  nidn char(10) UNIQUE,
  nama varchar(100) NOT NULL,
  gelar_depan varchar(20),
  gelar_belakang varchar(30),
  jenis_pegawai varchar(10) NOT NULL CHECK (jenis_pegawai IN ('dosen', 'tendik')),
  id_unit integer NOT NULL REFERENCES kepegawaian.unit_kerja (id_unit),
  kode_jabfung varchar(4) REFERENCES kepegawaian.jabatan_fungsional (kode),
  status_aktif boolean NOT NULL DEFAULT true,
  tanggal_lahir date NOT NULL,
  nik char(16),
  alamat text,
  no_hp varchar(20),
  email varchar(100),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CHECK (jenis_pegawai = 'tendik' OR (nidn IS NOT NULL AND kode_jabfung IS NOT NULL))
);

CREATE INDEX ix_pegawai_unit_nidn ON kepegawaian.pegawai (id_unit, nidn);
CREATE INDEX ix_pegawai_updated ON kepegawaian.pegawai (updated_at);

INSERT INTO kepegawaian.unit_kerja (id_unit, kode, nama) VALUES
  (1, 'TRIN', 'Unit TRIN (sintetis)'),
  (2, 'TMS', 'Unit TMS (sintetis)'),
  (3, 'TPM', 'Unit TPM (sintetis)'),
  (4, 'TPL', 'Unit TPL (sintetis)'),
  (5, 'TOM', 'Unit TOM (sintetis)'),
  (6, 'TME', 'Unit TME (sintetis)'),
  (7, 'TMI', 'Unit TMI (sintetis)'),
  (8, 'TIN', 'Unit TIN (sintetis)'),
  (9, 'MBI', 'Unit MBI (sintetis)'),
  (10, 'PPM', 'Unit PPM (sintetis)'),
  (11, 'PEM', 'Unit PEM (sintetis)'),
  (12, 'AKT', 'Unit AKT (sintetis)');

INSERT INTO kepegawaian.jabatan_fungsional (kode, nama, urutan) VALUES
  ('TP', 'Tenaga Pengajar', 0),
  ('AA', 'Asisten Ahli', 1),
  ('L', 'Lektor', 2),
  ('LK', 'Lektor Kepala', 3),
  ('GB', 'Guru Besar', 4);

-- 600 dosen (n 1..600) dan 400 tenaga kependidikan (n 601..1000).
INSERT INTO kepegawaian.pegawai (
  id_pegawai, nip, nidn, nama, gelar_depan, gelar_belakang, jenis_pegawai, id_unit,
  kode_jabfung, status_aktif, tanggal_lahir, nik, alamat, no_hp, email, created_at, updated_at
)
SELECT
  n,
  '99' || lpad(n::text, 16, '0'),
  CASE WHEN dosen THEN '99' || lpad(n::text, 8, '0') END,
  (ARRAY[
    'Ahmad', 'Budi', 'Citra', 'Dewi', 'Eka', 'Fajar', 'Gita', 'Hendra', 'Indah', 'Joko',
    'Kartika', 'Lukman', 'Maya', 'Nanda', 'Oki', 'Putri', 'Qori', 'Rizky', 'Sari', 'Taufik',
    'Umar', 'Vina', 'Wahyu', 'Yuni', 'Zaki', 'Ma''ruf', 'Nu''man', 'Syafi''i', 'Ni''mah',
    'Mu''min', 'Agus', 'Bayu', 'Dian', 'Fitri', 'Galih', 'Ilham', 'Nurul', 'Rina', 'Sinta',
    'Yoga'
  ])[1 + n % 40] || ' ' || (ARRAY[
    'Pratama', 'Saputra', 'Wijaya', 'Kusuma', 'Hidayat', 'Nugraha', 'Permana', 'Ramadhan',
    'Setiawan', 'Gunawan', 'Siregar', 'Nasution', 'Harahap', 'Simanjuntak', 'Sitompul',
    'Lubis', 'Tanjung', 'Sembiring', 'Ginting', 'Purba', 'Rahmawati', 'Anggraini', 'Lestari',
    'Maharani', 'Wulandari', 'Fauzi', 'Hakim', 'Firmansyah', 'Kurniawan', 'Susanto',
    'Hartono', 'Suryadi', 'Hamzah', 'Iskandar', 'Sudrajat', 'Supriatna', 'Mulyana'
  ])[1 + (n / 40) % 37],
  CASE
    WHEN jabfung = 'GB' THEN 'Prof.'
    WHEN dosen AND n % 5 = 0 THEN 'Dr.'
  END,
  CASE
    WHEN dosen THEN (ARRAY['S.T., M.T.', 'S.Kom., M.Kom.', 'S.T., M.Eng.', 'S.E., M.M.'])[1 + n % 4]
    ELSE (ARRAY['S.Kom.', 'A.Md.', 'S.E.', NULL])[1 + n % 4]
  END,
  CASE WHEN dosen THEN 'dosen' ELSE 'tendik' END,
  1 + n % 12,
  jabfung,
  n % 37 <> 0,
  date '1960-01-01' + (n * 7919) % 14600,
  '99' || lpad((n * 7919)::text, 14, '0'),
  'Jl. Sintetis No. ' || (1 + n % 250) || ', Bandung',
  '+62000' || lpad(n::text, 7, '0'),
  'pegawai' || n || '@contoh.invalid',
  timestamptz '2015-01-01 08:00:00+07' + n * interval '1 day',
  timestamptz '2026-12-01 08:00:00+07' - ((n * 7919) % 525600) * interval '1 minute'
FROM (
  SELECT
    n,
    n <= 600 AS dosen,
    CASE
      WHEN n > 600 THEN NULL
      WHEN n % 20 < 3 THEN 'TP'
      WHEN n % 20 < 9 THEN 'AA'
      WHEN n % 20 < 15 THEN 'L'
      WHEN n % 20 < 19 THEN 'LK'
      ELSE 'GB'
    END AS jabfung
  FROM generate_series(1, 1000) AS n
) dasar;

-- View integrasi milik System Owner: hanya dosen dan kolom yang disepakati.
CREATE SCHEMA apihub;

CREATE VIEW apihub.v_dosen AS
SELECT
  p.nidn,
  p.nip,
  concat_ws(' ', p.gelar_depan, p.nama || coalesce(', ' || p.gelar_belakang, '')) AS nama_lengkap,
  u.kode AS kode_unit,
  p.kode_jabfung AS jabatan_fungsional,
  p.status_aktif,
  p.updated_at
FROM kepegawaian.pegawai p
JOIN kepegawaian.unit_kerja u ON u.id_unit = p.id_unit
WHERE p.jenis_pegawai = 'dosen';

-- Statistik kueri untuk kriteria K-4 (butuh shared_preload_libraries di command compose).
CREATE EXTENSION pg_stat_statements;
