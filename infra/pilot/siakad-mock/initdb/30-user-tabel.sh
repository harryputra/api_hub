#!/bin/bash
# S4 (rencana pilot §3): System Owner memberi user hanya-SELECT ke tabel apa adanya, tanpa view.
# Hak sengaja level tabel (termasuk kolom NIK, alamat, dan lainnya): kondisi terburuk yang
# realistis, sehingga deskriptor menjadi satu-satunya penyaring kolom dan pilot mengukurnya.
#
# Entrypoint men-source berkas .sh yang tidak executable dan menjalankan yang executable; skrip
# ini aman untuk keduanya (subshell menjaga `set -eu` tidak bocor ke entrypoint).
(
  set -eu

  : "${SOURCE_SIAKAD_TABLE_USER:?SOURCE_SIAKAD_TABLE_USER wajib diisi}"
  : "${SOURCE_SIAKAD_TABLE_PASSWORD:?SOURCE_SIAKAD_TABLE_PASSWORD wajib diisi}"
  # Nilai disisipkan ke SQL: hanya huruf, angka, dan garis bawah yang diterima.
  case "$SOURCE_SIAKAD_TABLE_USER$SOURCE_SIAKAD_TABLE_PASSWORD" in
    *[!A-Za-z0-9_]*)
      echo "Nama user dan sandi siakad hanya boleh huruf, angka, dan garis bawah." >&2
      exit 1
      ;;
  esac

  MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql --protocol=socket -uroot -hlocalhost \
    --socket="${SOCKET:-/var/run/mysqld/mysqld.sock}" <<SQL
CREATE USER '${SOURCE_SIAKAD_TABLE_USER}'@'%' IDENTIFIED BY '${SOURCE_SIAKAD_TABLE_PASSWORD}'
  WITH MAX_USER_CONNECTIONS 10;
GRANT SELECT ON siakad.mhs TO '${SOURCE_SIAKAD_TABLE_USER}'@'%';
GRANT SELECT ON siakad.prodi TO '${SOURCE_SIAKAD_TABLE_USER}'@'%';
SQL
)
