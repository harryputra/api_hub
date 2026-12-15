-- siakad-mock: tiruan sistem akademik lama untuk pilot ADR-015. Semua data sintetis.
-- Kebiasaan sistem lama yang sengaja ditiru (rencana pilot §4): latin1, tanpa foreign key, hanya
-- primary key, kode status satu huruf, tanggal 0000-00-00, penghapusan lunak, program studi
-- sebagai id numerik, dan kolom sensitif (NIK, nama ibu, alamat, nomor HP) di tabel yang sama.
-- Dijalankan entrypoint image mysql hanya saat volume data masih kosong.
SET SESSION sql_mode = 'NO_ENGINE_SUBSTITUTION';

CREATE DATABASE siakad CHARACTER SET latin1 COLLATE latin1_swedish_ci;
USE siakad;

CREATE TABLE prodi (
  id_prodi INT NOT NULL,
  kode_prodi VARCHAR(10) NOT NULL,
  nama_prodi VARCHAR(100) NOT NULL,
  jenjang CHAR(2) NOT NULL,
  PRIMARY KEY (id_prodi)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;

-- status_mhs: A aktif, C cuti, L lulus, D drop out, K keluar. Kode X tidak terdokumentasi
-- (meniru kode lama yang masih tersisa di data) dan tidak ada di peta enum deskriptor.
CREATE TABLE mhs (
  nim VARCHAR(12) NOT NULL,
  nama VARCHAR(100) NOT NULL,
  id_prodi INT NOT NULL,
  angkatan SMALLINT NOT NULL,
  status_mhs CHAR(1) NOT NULL DEFAULT 'A',
  tgl_masuk DATE NOT NULL,
  tgl_lulus DATE NOT NULL DEFAULT '0000-00-00',
  ipk DECIMAL(3,2) DEFAULT NULL,
  nik VARCHAR(16) DEFAULT NULL,
  nama_ibu VARCHAR(100) DEFAULT NULL,
  alamat VARCHAR(200) DEFAULT NULL,
  no_hp VARCHAR(20) DEFAULT NULL,
  email VARCHAR(100) DEFAULT NULL,
  is_deleted TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (nim)
) ENGINE=InnoDB DEFAULT CHARSET=latin1;
