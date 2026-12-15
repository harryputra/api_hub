#!/bin/sh
# User hanya-SELECT ke view apihub.v_dosen (S3), maksimum 10 koneksi. Basis data simpeg tertutup
# untuk PUBLIC; user view tidak punya hak ke skema kepegawaian.
#
# Entrypoint men-source berkas .sh yang tidak executable dan menjalankan yang executable; subshell
# menjaga `set -eu` tidak bocor ke shell entrypoint.
(
  set -eu

  : "${SOURCE_SIMPEG_VIEW_USER:?SOURCE_SIMPEG_VIEW_USER wajib diisi}"
  : "${SOURCE_SIMPEG_VIEW_PASSWORD:?SOURCE_SIMPEG_VIEW_PASSWORD wajib diisi}"

  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    -v view_user="$SOURCE_SIMPEG_VIEW_USER" \
    -v view_password="$SOURCE_SIMPEG_VIEW_PASSWORD" <<'SQL'
CREATE ROLE :"view_user" LOGIN PASSWORD :'view_password' CONNECTION LIMIT 10;
REVOKE CONNECT ON DATABASE simpeg FROM PUBLIC;
GRANT CONNECT ON DATABASE simpeg TO :"view_user";
GRANT USAGE ON SCHEMA apihub TO :"view_user";
GRANT SELECT ON apihub.v_dosen TO :"view_user";
SQL
)
