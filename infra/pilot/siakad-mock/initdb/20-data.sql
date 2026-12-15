-- Data sintetis siakad-mock: 12 program studi (kode SYNTHETIC_ORGANIZATION_UNITS) dan 50.000
-- mahasiswa. Deterministik: setiap nilai diturunkan dari nomor urut n (0..49999), tanpa RAND(),
-- sehingga setiap stack pilot berisi data yang sama persis.
--   NIK     : awalan 99 (kode provinsi tidak ada) agar tidak pernah sama dengan NIK nyata.
--   No. HP  : awalan +62000 (tidak dipakai operator mana pun).
--   Email   : domain .invalid (RFC 2606).
SET SESSION sql_mode = 'NO_ENGINE_SUBSTITUTION';
USE siakad;

INSERT INTO prodi (id_prodi, kode_prodi, nama_prodi, jenjang) VALUES
  (1, 'TRIN', 'Unit TRIN (sintetis)', 'D4'),
  (2, 'TMS', 'Unit TMS (sintetis)', 'D3'),
  (3, 'TPM', 'Unit TPM (sintetis)', 'D4'),
  (4, 'TPL', 'Unit TPL (sintetis)', 'D3'),
  (5, 'TOM', 'Unit TOM (sintetis)', 'D4'),
  (6, 'TME', 'Unit TME (sintetis)', 'D3'),
  (7, 'TMI', 'Unit TMI (sintetis)', 'D4'),
  (8, 'TIN', 'Unit TIN (sintetis)', 'D3'),
  (9, 'MBI', 'Unit MBI (sintetis)', 'D4'),
  (10, 'PPM', 'Unit PPM (sintetis)', 'D3'),
  (11, 'PEM', 'Unit PEM (sintetis)', 'D4'),
  (12, 'AKT', 'Unit AKT (sintetis)', 'D3');

-- Tabel bantu biasa (bukan TEMPORARY): MySQL menolak tabel sementara dirujuk lima kali dalam
-- satu kueri.
CREATE TABLE _angka (d TINYINT NOT NULL PRIMARY KEY) ENGINE=InnoDB;
INSERT INTO _angka (d) VALUES (0), (1), (2), (3), (4), (5), (6), (7), (8), (9);

INSERT INTO mhs (
  nim, nama, id_prodi, angkatan, status_mhs, tgl_masuk, tgl_lulus, ipk,
  nik, nama_ibu, alamat, no_hp, email, is_deleted, updated_at
)
SELECT
  nim,
  CONCAT(
    ELT(1 + n % 40,
      'Ahmad', 'Budi', 'Citra', 'Dewi', 'Eka', 'Fajar', 'Gita', 'Hendra', 'Indah', 'Joko',
      'Kartika', 'Lukman', 'Maya', 'Nanda', 'Oki', 'Putri', 'Qori', 'Rizky', 'Sari', 'Taufik',
      'Umar', 'Vina', 'Wahyu', 'Yuni', 'Zaki', 'Ma''ruf', 'Nu''man', 'Syafi''i', 'Ni''mah',
      'Mu''min', 'Agus', 'Bayu', 'Dian', 'Fitri', 'Galih', 'Ilham', 'Nurul', 'Rina', 'Sinta',
      'Yoga'),
    ' ',
    ELT(1 + (n DIV 40) % 37,
      'Pratama', 'Saputra', 'Wijaya', 'Kusuma', 'Hidayat', 'Nugraha', 'Permana', 'Ramadhan',
      'Setiawan', 'Gunawan', 'Siregar', 'Nasution', 'Harahap', 'Simanjuntak', 'Sitompul',
      'Lubis', 'Tanjung', 'Sembiring', 'Ginting', 'Purba', 'Rahmawati', 'Anggraini', 'Lestari',
      'Maharani', 'Wulandari', 'Fauzi', 'Hakim', 'Firmansyah', 'Kurniawan', 'Susanto',
      'Hartono', 'Suryadi', 'Hamzah', 'Iskandar', 'Sudrajat', 'Supriatna', 'Mulyana')
  ),
  id_prodi,
  angkatan,
  status_mhs,
  MAKEDATE(angkatan, 213 + n % 20),
  CASE
    WHEN status_mhs = 'L'
      THEN DATE_FORMAT(
        MAKEDATE(angkatan + 3 + n % 2, 1) + INTERVAL IF(n % 4 < 2, 66, 250) DAY, '%Y-%m-%d')
    ELSE '0000-00-00'
  END,
  IF(angkatan = 2026, NULL, 2.00 + ((n * 37) % 200) / 100),
  CONCAT('99', LPAD(n * 7919, 14, '0')),
  CONCAT(
    ELT(1 + (n DIV 7) % 10,
      'Siti', 'Aminah', 'Fatimah', 'Ratna', 'Yanti', 'Euis', 'Neneng', 'Iis', 'Tati', 'Popon'),
    ' ',
    ELT(1 + (n DIV 13) % 8,
      'Rohmah', 'Sumiati', 'Kurniasih', 'Hayati', 'Rukmini', 'Komariah', 'Nurhayati', 'Suryani')
  ),
  CONCAT('Jl. Sintetis No. ', 1 + n % 250, ', Bandung'),
  CONCAT('+62000', LPAD(n, 7, '0')),
  CONCAT(nim, '@mhs.contoh.invalid'),
  IF(n % 211 = 0, 1, 0),
  TIMESTAMP('2026-12-01 08:00:00') - INTERVAL ((n * 7919) % 525600) MINUTE
FROM (
  SELECT
    n,
    angkatan,
    id_prodi,
    CONCAT(angkatan, LPAD(id_prodi, 2, '0'), LPAD(n, 5, '0')) AS nim,
    CASE
      WHEN n % 997 = 0 THEN 'X'
      WHEN angkatan >= 2023 THEN
        CASE WHEN b < 92 THEN 'A' WHEN b < 97 THEN 'C' ELSE 'K' END
      WHEN angkatan >= 2019 THEN
        CASE WHEN b < 55 THEN 'L' WHEN b < 85 THEN 'A' WHEN b < 90 THEN 'C'
             WHEN b < 95 THEN 'D' ELSE 'K' END
      ELSE
        CASE WHEN b < 85 THEN 'L' WHEN b < 93 THEN 'D' ELSE 'K' END
    END AS status_mhs
  FROM (
    SELECT n, 2015 + n % 12 AS angkatan, 1 + (n DIV 12) % 12 AS id_prodi, (n * 31) % 100 AS b
    FROM (
      SELECT a.d + 10 * b.d + 100 * c.d + 1000 * e.d + 10000 * f.d AS n
      FROM _angka a
      CROSS JOIN _angka b
      CROSS JOIN _angka c
      CROSS JOIN _angka e
      CROSS JOIN _angka f
      WHERE f.d < 5
    ) urut
  ) dasar
) mahasiswa;

DROP TABLE _angka;
