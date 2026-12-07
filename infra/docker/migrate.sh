#!/bin/sh
# Entrypoint job migrate: migrasi skema, seed esensial (referensi + admin dari ADMIN_EMAIL /
# ADMIN_PASSWORD), lalu seed demo HANYA bila SEED_DEMO=true. Produksi tidak pernah menyetelnya.
set -eu

echo "[migrate] menerapkan migrasi skema"
npm run --silent migrate:deploy

echo "[migrate] seed esensial"
npm run --silent seed:essential

if [ "${SEED_DEMO:-false}" = "true" ]; then
  echo "[migrate] seed demo (SEED_DEMO=true)"
  npm run --silent seed:demo
else
  echo "[migrate] seed demo dilewati (SEED_DEMO bukan true)"
fi

echo "[migrate] selesai"
