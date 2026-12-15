# POLMAN API HUB — panduan Claude Code

> File ini dimuat otomatis di setiap sesi. Jaga ≤ 80 baris: hanya fakta yang sering dibutuhkan.
> Aturan global ada di `~/.claude/CLAUDE.md`; SOP hemat token di `~/.claude/rujukan/sop-hemat-token.md`.

@docs/STATUS.md

## Ringkas

- Tujuan: gerbang API resmi Polman Bandung. Aplikasi prodi/unit membaca data sistem sumber
  (publikasi, kepegawaian, akademik, ...) lewat API berizin, bukan koneksi database langsung.
- Tier: 2 production-track · SDD: `docs/SDD.md` (sumber keputusan teknis tunggal; ADR di `docs/adr/`)
- Dokumen dasar: `PRD_SDD_POLMAN_API_HUB.docx` (v1.0), `docs/EVALUASI_PRD_*.md` (temuan EV-xx),
  `docs/RENCANA_PENGEMBANGAN_*.md` (rilis R0–R3, epic EP-xx, ADR-xxx).
- Stack: NestJS 12 (ESM) + Prisma 7 + PostgreSQL 17 · Valkey 8 · Keycloak 26 · APISIX 3.21 ·
  Prometheus/Grafana/Loki/Alloy. pnpm 10 lewat corepack, Vitest 4, oxlint `--type-aware`.

## Struktur

- `apps/data-service` data plane API-01 (tanpa PostgreSQL; kebijakan dari snapshot Redis, ADR-003)
- `apps/management-api` control plane API-26/API-30 · `apps/worker` outbox, sinkron penuh, heartbeat
- `apps/admin-cli` login Device Authorization Grant · `apps/mock-source` sumber publikasi sintetis
  (`MOCK_MODE=vendor`: REST gaya vendor untuk pilot S2)
- `packages/contracts` katalog galat, endpoint, skema zod, OpenAPI (`openapi/*.yaml`)
- `packages/policy` evaluator akses, constraint, kunci Redis, skrip Lua · `packages/db` Prisma, seed,
  publisher snapshot, `@apihub/db/testing` · `packages/observability` log pino, metrik, config ·
  `packages/jwks` sumber kunci JWKS (cache, stale-if-error) untuk Data Service dan Management API
- `packages/source-descriptor` format deskriptor sumber ADR-015 (YAML + zod) · `packages/source-engine`
  mesin SQL/HTTP deklaratif, satu-satunya pembawa driver `pg`/`mysql2` · `infra/pilot/` sumber tiruan
  siakad (MySQL), simpeg (PostgreSQL), vendor-mock; deskriptor pilot di `infra/pilot/descriptors`
- `tests/e2e` suite E2E R0 (variabel `E2E_*`) · `infra/` compose, Dockerfile, Keycloak, APISIX,
  Valkey ACL, observabilitas, `runner/runner.mjs` · `.github/workflows/ci.yml`
- Paket workspace diekspor dari `dist`: setelah mengubah `packages/*/src`, jalankan
  `pnpm build:packages` sebelum typecheck/test aplikasi.

## Perintah

Prefiks semua perintah pnpm dengan `COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm` (pnpm global = 9).

| Tujuan | Perintah |
| --- | --- |
| Dev lokal (infra di Compose, aplikasi di host) | `./run.sh` · `./run.sh up/down/logs/status/doctor` |
| Demo lokal (semua di Compose, data sintetis) | `./run.sh demo` · `demo-down` · `demo-reset` |
| Produksi (server, butuh izin user) | `./run.sh deploy` · `prod-logs` · `prod-down` |
| Stack CI + E2E | `./run.sh ci` · `ci-down` (hapus volume CI) |
| Test satu paket / file | `pnpm --filter @apihub/<paket> test` · `pnpm exec vitest run <file>` (di folder paket) |
| Test semua (unit) / integrasi | `pnpm test` · `pnpm test:integration` (butuh `TEST_DATABASE_ADMIN_URL`, `TEST_REDIS_URL`) |
| Typecheck / lint / format | `pnpm typecheck` · `pnpm lint` (dari root, PowerShell) · `pnpm format:check` |
| Cek infra | `pnpm check:compose` · `pnpm check:apisix` (APISIX dibangkitkan dari katalog: `gen:apisix`) · `pnpm check:descriptors` |
| PoC gateway ADR-001 | `pnpm poc:gateway` (±55 menit) · `--quick` uji asap · `--only 2,3,8` · stack `apihub-poc` 1848x |
| Uji Keycloak mati (T-1) | `pnpm poc:keycloak-outage` (±16 menit) terhadap stack `ci` yang hidup (`./run.sh ci-up`) |
| Pilot ADR-015 | `pnpm pilot:sources up` · `integrasi` (view siakad) · `status` · `down` · stack `apihub-pilot` 1858x |
| Migrasi DB | `pnpm --filter @apihub/db migrate:deploy` · `seed:essential` · `seed:demo` |

## Konvensi project

- Bahasa dokumen dan komunikasi: Indonesia. Kode, nama field API, scope: Inggris.
- Rujuk ID temuan (EV-xx), epic (EP-xx), FR/NFR, dan ADR di commit body dan dokumen.
- Data sistem sumber asli belum tersedia: dev dan demo memakai data sintetis, jangan salin data produksi.
- Import antar-workspace dibatasi ADR-010 (`scripts/check-boundaries.mjs`); Data Service tidak boleh
  mengimpor `@apihub/db`.
- Nama metrik mengikuti SDD §11.1; dasbor dan alert di `infra/observability` bergantung padanya.

## Jangan dibaca / jangan disentuh

- `*.docx` (versi biner dokumen; baca versi `.md`-nya).
- `.env*` selain `.env.example` dan `.env.demo.example` (runner membuat `.env.ci`/`.env.demo` sendiri).
- `pnpm-lock.yaml` (jangan dibaca; cukup `pnpm install`).
