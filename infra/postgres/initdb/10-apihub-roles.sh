#!/bin/sh
# Dijalankan entrypoint image postgres hanya saat volume data masih kosong (inisialisasi pertama).
# Membuat role per layanan dan dua basis data terpisah (SDD §6.4, §10.1). Hak tabel diberikan
# oleh migrasi Prisma milik apihub_owner, bukan di sini.
#
# Entrypoint men-source berkas .sh yang tidak executable; subshell menjaga `set -eu` tidak
# bocor ke shell entrypoint, sedangkan kegagalan tetap menghentikan inisialisasi.
(
  set -eu

  : "${APIHUB_OWNER_PASSWORD:?APIHUB_OWNER_PASSWORD wajib diisi}"
  : "${APIHUB_MGMT_PASSWORD:?APIHUB_MGMT_PASSWORD wajib diisi}"
  : "${APIHUB_WORKER_PASSWORD:?APIHUB_WORKER_PASSWORD wajib diisi}"
  : "${KEYCLOAK_DB_PASSWORD:?KEYCLOAK_DB_PASSWORD wajib diisi}"

  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -v owner_password="$APIHUB_OWNER_PASSWORD" \
    -v mgmt_password="$APIHUB_MGMT_PASSWORD" \
    -v worker_password="$APIHUB_WORKER_PASSWORD" \
    -v keycloak_password="$KEYCLOAK_DB_PASSWORD" <<'SQL'
CREATE ROLE apihub_owner LOGIN PASSWORD :'owner_password';
CREATE ROLE apihub_mgmt LOGIN PASSWORD :'mgmt_password';
CREATE ROLE apihub_worker LOGIN PASSWORD :'worker_password';
CREATE ROLE keycloak LOGIN PASSWORD :'keycloak_password';

CREATE DATABASE apihub OWNER apihub_owner;
CREATE DATABASE keycloak OWNER keycloak;

REVOKE CONNECT ON DATABASE apihub FROM PUBLIC;
REVOKE CONNECT ON DATABASE keycloak FROM PUBLIC;
GRANT CONNECT ON DATABASE apihub TO apihub_mgmt, apihub_worker;
SQL

  # Basis data bayangan untuk `prisma migrate dev` (SHADOW_DATABASE_URL). Hanya mode dev.
  if [ "${APIHUB_CREATE_SHADOW_DB:-false}" = "true" ]; then
    psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
CREATE DATABASE apihub_shadow OWNER apihub_owner;
REVOKE CONNECT ON DATABASE apihub_shadow FROM PUBLIC;
SQL
  fi
)
