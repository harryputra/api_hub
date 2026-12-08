#!/usr/bin/env bash
# ======================================================================
# Runner POLMAN API HUB (SDD §10.3), diadaptasi dari _template-runner.
#
#   ./run.sh            setup penuh + dev lokal dengan data demo (infra di Compose, aplikasi di host)
#   ./run.sh demo       stack demo lengkap di Compose, build produksi (apihub-demo, port 181xx)
#   ./run.sh deploy     produksi: migrasi + seed esensial, layanan detached (apihub-prod, 182xx)
#   ./run.sh help
#
# Stack dev, demo, prod, dan ci terpisah (nama project, volume, jaringan, container, port), jadi
# dapat berjalan bersamaan di satu host tanpa bercampur data.
# ======================================================================
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="apihub"
COMPOSE_DIR="infra/compose"
HELPER="infra/runner/runner.mjs"
NODE_IMAGE="node:24.23.0-trixie-slim"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# ---------- warna ----------
if [ -t 1 ]; then R='\033[0;31m';G='\033[0;32m';Y='\033[1;33m';B='\033[0;34m';C='\033[0;36m';N='\033[0m';BOLD='\033[1m'
else R='';G='';Y='';B='';C='';N='';BOLD=''; fi
log(){ echo -e "${C}▶${N} $*"; }; ok(){ echo -e "${G}✔${N} $*"; }
warn(){ echo -e "${Y}⚠${N} $*"; }; err(){ echo -e "${R}✖${N} $*" >&2; }
hr(){ echo -e "${B}────────────────────────────────────────────────────────────────${N}"; }

# ---------- prasyarat ----------
DC_BIN=()
detect_dc(){ if docker compose version >/dev/null 2>&1; then DC_BIN=(docker compose); fi; }
need_docker(){
  command -v docker >/dev/null 2>&1 || { err "Docker belum terpasang."; exit 1; }
  docker info >/dev/null 2>&1 || { err "Docker daemon mati. Aktifkan Docker."; exit 1; }
  detect_dc; [ "${#DC_BIN[@]}" -gt 0 ] || { err "Plugin docker compose v2 tidak ada."; exit 1; }
}
need_node(){
  command -v node >/dev/null 2>&1 || { err "Node.js >= 22.12 dibutuhkan mode ini (aplikasi berjalan di host)."; exit 1; }
  node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)' \
    || { err "Node.js $(node --version) terlalu lama; butuh >= 22.12."; exit 1; }
  command -v corepack >/dev/null 2>&1 || { err "corepack tidak ada (ikut Node.js)."; exit 1; }
}

# Alat bantu Node (env-init, check-secrets, dev-*, e2e-env). Server tanpa Node memakai image node.
helper(){
  if command -v node >/dev/null 2>&1; then node "$HELPER" "$@"
  else MSYS_NO_PATHCONV=1 docker run --rm -v "$PWD:/work" -w /work -u "$(id -u):$(id -g)" "$NODE_IMAGE" node "$HELPER" "$@"
  fi
}

# ---------- mode ----------
MODE=""; ENV_FILE=""; ENV_EX=""; GW_PORT=""; KC_PORT=""; GRAFANA_PORT=""; PORTS=()
set_mode(){
  MODE="$1"
  case "$MODE" in
    dev)  ENV_FILE=".env";      ENV_EX=".env.example";      GW_PORT=18080; KC_PORT=18081; GRAFANA_PORT=18090
          PORTS=(18080 18081 18083 18084 18085 18086 19083 19084 19086 15432 16379)
          export APIHUB_PUBLIC_URL="http://localhost:18080" KEYCLOAK_REALM_VARIANT=nonprod SEED_DEMO=false ;;
    demo) ENV_FILE=".env.demo"; ENV_EX=".env.demo.example"; GW_PORT=18180; KC_PORT=18181; GRAFANA_PORT=18190
          PORTS=(18180 18181)
          export APIHUB_PUBLIC_URL="http://localhost:18180" KEYCLOAK_REALM_VARIANT=nonprod SEED_DEMO=true ;;
    prod) ENV_FILE=".env";      ENV_EX=".env.example";      GW_PORT=18280; KC_PORT=18281; GRAFANA_PORT=18290
          PORTS=(18280 18281)
          # Produksi tidak pernah memuat realm uji dan tidak pernah menjalankan seed demo.
          export KEYCLOAK_REALM_VARIANT=prod SEED_DEMO=false ;;
    ci)   ENV_FILE=".env.ci";   ENV_EX=".env.example";      GW_PORT=18380; KC_PORT=18381; GRAFANA_PORT=""
          PORTS=(18380 18381 18383 18384 18386 15433 16380)
          export APIHUB_PUBLIC_URL="http://localhost:18380" KEYCLOAK_REALM_VARIANT=nonprod SEED_DEMO=true ;;
    *) err "Mode tidak dikenal: $MODE"; exit 1 ;;
  esac
  export APIHUB_MODE="$MODE" COMPOSE_PROJECT_NAME="${APP_NAME}-${MODE}"
}

env_get(){ # env_get KUNCI -> nilai dari $ENV_FILE (tanpa tanda kutip)
  [ -f "$ENV_FILE" ] || return 0
  grep -E "^${1}=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

ensure_env(){
  [ -f "$ENV_FILE" ] && return 0
  if [ "$MODE" = "prod" ]; then helper env-init "$ENV_FILE" "$ENV_EX"
  else helper env-init "$ENV_FILE" "$ENV_EX" --generate; fi
}

set_profiles(){
  local p
  case "$MODE" in
    dev)       p="data,keycloak,gateway" ;;
    demo|ci)   p="data,keycloak,gateway,app,mock" ;;
    prod)      p="$(env_get APIHUB_PROD_PROFILES)"; p="${p:-data,keycloak,gateway,app}" ;;
  esac
  if [ "$MODE" != "prod" ] && [ "$(env_get APIHUB_OBS)" = "true" ]; then p="${p},obs"; fi
  export COMPOSE_PROFILES="$p"
}
has_profile(){ case ",${COMPOSE_PROFILES}," in *",$1,"*) return 0;; *) return 1;; esac; }

dc(){ "${DC_BIN[@]}" -f "$COMPOSE_DIR/compose.yaml" -f "$COMPOSE_DIR/compose.$MODE.yaml" --env-file "$ENV_FILE" "$@"; }
prepare(){ need_docker; set_mode "$1"; ensure_env; set_profiles; }

# ---------- port & kesiapan ----------
port_busy(){ (exec 3<>"/dev/tcp/127.0.0.1/$1") >/dev/null 2>&1; }
port_ours(){ [ -n "$(docker ps -q --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME}" --filter "publish=$1")" ]; }
check_ports(){
  local p bad=0
  if has_profile obs && [ -n "$GRAFANA_PORT" ]; then PORTS+=("$GRAFANA_PORT"); fi
  for p in "${PORTS[@]}"; do
    if port_busy "$p" && ! port_ours "$p"; then err "Port ${BOLD}$p${N} sudah dipakai proses/container lain."; bad=1; fi
  done
  [ "$bad" = 0 ] || { err "Bebaskan port di atas lalu ulangi (cek: ./run.sh doctor)."; exit 1; }
  ok "Port mode ${MODE} bebas atau dipakai stack ${COMPOSE_PROJECT_NAME} sendiri."
}
wait_http(){ # wait_http URL [detik]
  local url="$1" t="${2:-180}"
  log "Menunggu ${url} ..."
  while [ "$t" -gt 0 ]; do
    if command -v curl >/dev/null 2>&1; then curl -fsS -o /dev/null "$url" 2>/dev/null && { ok "Siap: ${url}"; return 0; }
    else wget -q -O /dev/null "$url" 2>/dev/null && { ok "Siap: ${url}"; return 0; }; fi
    sleep 2; t=$((t-2))
  done
  err "Belum merespons: ${url}. Cek: ./run.sh ${MODE}-logs (dev: ./run.sh logs)"; return 1
}

# ---------- cek secret placeholder (produksi) ----------
check_secrets(){
  local rc=0
  helper check-secrets "$ENV_FILE" || rc=$?
  [ "$rc" = 0 ] && return 0
  [ "$rc" = 3 ] || { err "Pemeriksaan secret gagal."; exit 1; }
  warn "Nilai contoh di ${BOLD}${ENV_FILE}${N} di atas WAJIB diganti sebelum produksi (SDD §10.3)."
  if [ -t 0 ]; then read -r -p "Lanjut deploy dengan nilai contoh? [y/N] " a
    case "${a:-N}" in y|Y) ;; *) err "Dibatalkan."; exit 1;; esac
  else warn "Non-interaktif: deploy dilanjutkan, tetapi GANTI nilai contoh segera."; fi
}

confirm_destroy(){ # confirm_destroy "<deskripsi>" [--yes]
  warn "Menghapus SEMUA data volume ${BOLD}$1${N} (${COMPOSE_PROJECT_NAME})."
  [ "$MODE" = "prod" ] && warn "${R}${BOLD}INI DATA PRODUKSI!${N}"
  [ "${2:-}" = "--yes" ] && return 0
  if [ -t 0 ]; then read -r -p "Ketik 'HAPUS' untuk konfirmasi: " a; [ "$a" = "HAPUS" ] || { err "Dibatalkan."; exit 1; }
  else err "Non-interaktif: tambahkan --yes untuk konfirmasi."; exit 1; fi
}

# ---------- ringkasan ----------
summary(){
  local url; url="${APIHUB_PUBLIC_URL:-$(env_get APIHUB_PUBLIC_URL)}"
  hr; echo -e "${BOLD}${G}  POLMAN API HUB — mode ${MODE^^}${N}  (project: ${COMPOSE_PROJECT_NAME})"; hr
  echo -e "  Gateway (data plane)   : ${C}${url}${N}   port host ${GW_PORT}"
  echo -e "  Health                 : ${url}/api/health"
  echo -e "  Token client data      : ${url}/realms/apihub-clients/protocol/openid-connect/token"
  echo -e "  Konsol Keycloak        : http://127.0.0.1:${KC_PORT}/admin  (akun bootstrap KEYCLOAK_ADMIN_* di ${ENV_FILE})"
  if [ "$MODE" = "dev" ]; then
    echo -e "  Management API         : http://127.0.0.1:18083     Data Service : http://127.0.0.1:18084"
    echo -e "  Mock Source            : http://127.0.0.1:18085     Worker       : http://127.0.0.1:18086/api/health"
    echo -e "  PostgreSQL             : 127.0.0.1:15432            Valkey       : 127.0.0.1:16379"
    echo -e "  Variabel uji E2E       : ./run.sh e2e-env"
  fi
  if has_profile obs && [ -n "$GRAFANA_PORT" ]; then
    echo -e "  Grafana                : http://127.0.0.1:${GRAFANA_PORT}  (admin / GRAFANA_ADMIN_PASSWORD di ${ENV_FILE})"
  fi
  hr
  case "$MODE" in
    dev|demo)
      echo -e "  ${BOLD}Data demo sintetis${N} ter-seed. Akun admin (realm apihub-portal, login via admin CLI):"
      echo -e "    email : $(env_get ADMIN_EMAIL)"
      echo -e "    sandi : $(env_get ADMIN_PASSWORD)   (sementara; wajib diganti saat login pertama)"
      echo -e "  Client konsumen contoh (client credentials, rahasia DEMO_CONSUMER_SECRET):"
      echo -e "    dashboard-kinerja-dosen-production  grant aktif"
      echo -e "    sinta-sync-production               grant ditangguhkan (403)"
      echo -e "    rahasia: $(env_get DEMO_CONSUMER_SECRET)"
      echo "  Contoh:"
      echo "    curl -s -u dashboard-kinerja-dosen-production:<rahasia> -d grant_type=client_credentials \\"
      echo "      ${url}/realms/apihub-clients/protocol/openid-connect/token"
      echo "    curl -H \"Authorization: Bearer <access_token>\" ${url}/api/v1/publications"
      [ "$MODE" = "demo" ] && echo -e "  Reset data demo: ${Y}./run.sh demo-reset${N}"
      ;;
    prod)
      echo -e "  ${BOLD}PRODUKSI bersih${N}: tanpa data contoh, tanpa client uji. Admin pertama dari ${BOLD}${ENV_FILE}${N}:"
      echo -e "    email : $(env_get ADMIN_EMAIL)   (sandi = ADMIN_PASSWORD; wajib diganti saat login pertama)"
      ;;
  esac
  printf '%s
' "  Ukur TTFB: curl -s -o /dev/null -w \"TLS:%{time_appconnect} TTFB:%{time_starttransfer} Total:%{time_total}\\n\" ${url}/api/health"
  hr
}

# ---------- aksi ----------
do_dev(){ # do_dev [--install]
  need_node; prepare dev; check_ports
  if [ "${1:-}" = "--install" ] || [ ! -d node_modules ]; then
    log "Memasang dependensi (pnpm install --frozen-lockfile)..."; corepack pnpm install --frozen-lockfile
  fi
  log "Menjalankan infrastruktur dev (${COMPOSE_PROFILES})..."
  dc up -d --build --wait --wait-timeout 420
  log "Migrasi + seed esensial + seed demo (dari host)..."
  helper dev-migrate --demo
  summary
  log "Menjalankan aplikasi di host (watch). Ctrl+C menghentikan aplikasi; infra tetap jalan (./run.sh down)."
  helper dev-start
}

do_stack_up(){ # demo/prod/ci: semua layanan di Compose dengan build produksi
  log "Build image + start stack ${MODE} (${COMPOSE_PROFILES})..."
  # migrate berjalan lebih dulu (service_completed_successfully); gagal = up gagal.
  dc up -d --build --remove-orphans
  wait_http "http://127.0.0.1:${GW_PORT}/api/health" 300
}

do_demo(){
  prepare demo; check_ports; do_stack_up; summary
  echo -e "  ${Y}Ini mode lokal/demo. Untuk SERVER: ${BOLD}./run.sh deploy${N}"
}

do_deploy(){
  prepare prod
  hr; echo -e "${BOLD}  Mode PRODUKSI (bersih, tanpa data contoh)${N}  profil: ${COMPOSE_PROFILES}"; hr
  check_secrets; check_ports
  if has_profile gateway || has_profile app; then do_stack_up
  else log "Start stack ${MODE} (${COMPOSE_PROFILES})..."; dc up -d --build --remove-orphans; fi
  summary
}

do_ci_up(){
  need_node; prepare ci; check_ports
  do_stack_up
  wait_http "http://127.0.0.1:18383/api/health" 180
  wait_http "http://localhost:18380/realms/apihub-clients/.well-known/openid-configuration" 60
  ok "Stack CI siap. Variabel E2E: ./run.sh ci-env"
}

do_ci(){ # cermin job e2e CI: stack ci, build paket di host, lalu suite E2E; stack dibiarkan hidup
  do_ci_up
  log "Install dependensi dan build paket untuk suite E2E..."
  corepack pnpm install --frozen-lockfile
  corepack pnpm build:packages
  local vars line rc=0
  vars="$(helper e2e-env --mode ci)"
  while IFS= read -r line; do
    if [ -n "$line" ]; then export "${line?}"; fi
  done <<<"$vars"
  log "Menjalankan pnpm test:e2e..."
  corepack pnpm test:e2e || rc=$?
  if [ "$rc" -eq 0 ]; then ok "Suite E2E lulus."; else err "Suite E2E gagal (kode $rc). Log: ./run.sh ci-logs"; fi
  echo "  Stack ci tetap berjalan untuk diperiksa. Hentikan + hapus volume: ./run.sh ci-down"
  return "$rc"
}

do_down(){ prepare "$1"; dc down --remove-orphans; ok "Stack $1 dihentikan (data aman)."; }
do_restart(){
  prepare "$1"
  local services; services="$(dc ps --services --status running)"
  [ -n "$services" ] || { warn "Tidak ada service ${1} yang berjalan."; return 0; }
  # shellcheck disable=SC2086 # daftar service dipisah spasi
  dc restart $services; ok "Stack $1 direstart."
}
do_logs(){ local m="$1"; shift; prepare "$m"; dc logs -f --tail=200 "$@"; }
do_reset(){ local m="$1"; shift; prepare "$m"; confirm_destroy "stack $m" "${1:-}"; dc down -v --remove-orphans; ok "Stack $m + volume dihapus."; }

do_status(){
  need_docker
  local m
  for m in dev demo prod ci; do
    echo -e "${BOLD}— ${APP_NAME}-${m} —${N}"
    docker ps -a --filter "label=com.docker.compose.project=${APP_NAME}-${m}" --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
    echo
  done
}

do_doctor(){
  hr; echo -e "${BOLD}  Doctor${N}"; hr
  if command -v docker >/dev/null 2>&1; then ok "docker: $(docker --version)"; else err "docker: TIDAK ADA"; fi
  detect_dc
  if [ "${#DC_BIN[@]}" -gt 0 ]; then ok "compose: $(docker compose version --short)"; else err "docker compose v2: TIDAK ADA"; fi
  if command -v node >/dev/null 2>&1; then ok "node: $(node --version)"; else warn "node: tidak ada (wajib untuk dev dan ci)"; fi
  if command -v corepack >/dev/null 2>&1; then ok "pnpm: $(corepack pnpm --version 2>/dev/null || echo '?')"; else warn "corepack: tidak ada"; fi
  local f
  for f in .env.example .env.demo.example .env .env.demo; do
    if [ -f "$f" ]; then ok "$f ada"; else warn "$f belum ada"; fi
  done
  if [ "${#DC_BIN[@]}" -gt 0 ] && command -v node >/dev/null 2>&1; then
    node scripts/check-compose.mjs || err "Kebijakan Compose dilanggar (lihat di atas)."
  fi
  hr; echo -e "${BOLD}  Port host${N}"
  local m p
  for m in dev demo prod ci; do
    set_mode "$m"; PORTS+=("${GRAFANA_PORT}")
    for p in "${PORTS[@]}"; do
      [ -n "$p" ] || continue
      if port_busy "$p"; then
        if port_ours "$p"; then ok "[$m] $p dipakai ${COMPOSE_PROJECT_NAME}"; else warn "[$m] $p DIPAKAI proses/container lain"; fi
      fi
    done
  done
  ok "Port yang tidak tercantum bebas."
  hr
}

usage(){ cat <<EOF
$(echo -e "${BOLD}POLMAN API HUB — runner (SDD §10.3)${N}")
  ${BOLD}Dev (lokal)${N}      : (kosong) setup penuh + dev | up | down | restart | logs [svc] | reset [--yes]
                     e2e-env (variabel E2E_* untuk pnpm test:e2e terhadap stack dev)
  ${BOLD}Demo (lokal)${N}     : demo | demo-down | demo-restart | demo-logs [svc] | demo-reset [--yes]
  ${BOLD}Produksi (server)${N}: deploy|prod | prod-down | prod-restart | prod-logs [svc]
  ${BOLD}CI${N}               : ci (stack + E2E) | ci-up | ci-env [--github] | ci-logs | ci-down (hapus volume CI)
  ${BOLD}Umum${N}             : status | doctor | help
  dev = infra di Compose + aplikasi di host (watch) + data demo sintetis
  demo = semua di Compose, data contoh   •   deploy = BERSIH, admin dari .env
EOF
}

case "${1:-}" in
  "")               do_dev --install ;;
  up|start)         do_dev ;;
  down)             do_down dev ;;
  restart)          do_restart dev ;;
  logs)             shift; do_logs dev "$@" ;;
  reset)            shift; do_reset dev "$@" ;;
  e2e-env)          shift; prepare dev; helper e2e-env --mode dev "$@" ;;
  demo)             do_demo ;;
  demo-down)        do_down demo ;;
  demo-restart)     do_restart demo ;;
  demo-logs)        shift; do_logs demo "$@" ;;
  demo-reset)       shift; do_reset demo "$@" ;;
  deploy|prod)      do_deploy ;;
  prod-down)        do_down prod ;;
  prod-restart)     do_restart prod ;;
  prod-logs)        shift; do_logs prod "$@" ;;
  ci)               do_ci ;;
  ci-up)            do_ci_up ;;
  ci-env)           shift; prepare ci; helper e2e-env --mode ci "$@" ;;
  ci-logs)          prepare ci; dc logs --no-color --timestamps ;;
  ci-down)          prepare ci; dc down -v --remove-orphans; ok "Stack CI + volume dihapus." ;;
  status|ps)        do_status ;;
  doctor)           do_doctor ;;
  help|-h|--help)   usage ;;
  *) err "Perintah tak dikenal: $1"; echo; usage; exit 1 ;;
esac
