#!/bin/bash
# Paket integrasi siakad-mock (rencana pilot §4): meniru pekerjaan System Owner untuk S3 dan S5.
#   - basis data apihub_integrasi berisi view v_mahasiswa: hanya kolom yang disepakati, tanpa
#     baris terhapus, tanggal 0000-00-00 menjadi NULL, kode program studi sudah digabung;
#   - index pendukung batas organisasi dan angkatan dengan kunci urut nim;
#   - user hanya-SELECT ke view itu saja, maksimum 10 koneksi.
# Idempoten. Dijalankan harness di dalam container: pnpm pilot:sources integrasi.
set -eu

: "${SOURCE_SIAKAD_VIEW_USER:?SOURCE_SIAKAD_VIEW_USER wajib diisi}"
: "${SOURCE_SIAKAD_VIEW_PASSWORD:?SOURCE_SIAKAD_VIEW_PASSWORD wajib diisi}"
case "$SOURCE_SIAKAD_VIEW_USER$SOURCE_SIAKAD_VIEW_PASSWORD" in
  *[!A-Za-z0-9_]*)
    echo "Nama user dan sandi view siakad hanya boleh huruf, angka, dan garis bawah." >&2
    exit 1
    ;;
esac

run_sql() {
  MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --protocol=socket -uroot -hlocalhost \
    --socket=/var/run/mysqld/mysqld.sock "$@"
}

ensure_index() {
  local name="$1" columns="$2" count
  count="$(run_sql -N -B -e "SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = 'siakad' AND TABLE_NAME = 'mhs' AND INDEX_NAME = '${name}'")"
  if [ "$count" = "0" ]; then
    run_sql -e "CREATE INDEX ${name} ON siakad.mhs (${columns})"
    echo "index ${name} dibuat"
  fi
}

ensure_index ix_mhs_prodi_nim 'id_prodi, nim'
ensure_index ix_mhs_angkatan_nim 'angkatan, nim'

run_sql <<SQL
CREATE DATABASE IF NOT EXISTS apihub_integrasi CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;

CREATE OR REPLACE ALGORITHM = MERGE SQL SECURITY DEFINER VIEW apihub_integrasi.v_mahasiswa AS
SELECT
  m.nim,
  m.nama,
  p.kode_prodi,
  m.angkatan,
  m.status_mhs,
  NULLIF(m.tgl_lulus, '0000-00-00') AS tgl_lulus,
  m.updated_at
FROM siakad.mhs m
JOIN siakad.prodi p ON p.id_prodi = m.id_prodi
WHERE m.is_deleted = 0;

CREATE USER IF NOT EXISTS '${SOURCE_SIAKAD_VIEW_USER}'@'%' IDENTIFIED BY '${SOURCE_SIAKAD_VIEW_PASSWORD}';
ALTER USER '${SOURCE_SIAKAD_VIEW_USER}'@'%' IDENTIFIED BY '${SOURCE_SIAKAD_VIEW_PASSWORD}'
  WITH MAX_USER_CONNECTIONS 10;
GRANT SELECT ON apihub_integrasi.v_mahasiswa TO '${SOURCE_SIAKAD_VIEW_USER}'@'%';
SQL

echo "paket integrasi siakad terpasang: apihub_integrasi.v_mahasiswa, user ${SOURCE_SIAKAD_VIEW_USER}"
