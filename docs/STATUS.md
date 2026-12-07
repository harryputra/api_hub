# Status Project

> Catatan serah-terima antar sesi Claude Code (dimuat otomatis lewat CLAUDE.md).
> Perbarui di akhir setiap unit kerja. Maksimal ±100 baris — riwayat lengkap ada di `git log`.

## Kondisi terkini

- Fase: R0 Walking Skeleton di branch `feat/r0-walking-skeleton` (belum di-push, belum PR).
- Kode R0 lengkap: Data Service (API-01), Mock Source, Management API (API-26, API-30), Worker,
  CLI admin, paket contracts/policy/db/observability, infra Compose dev/demo/prod/ci, runner,
  CI GitHub Actions (static, integration, security, images, e2e).
- `docs/SDD.md` v0.9.2: penyesuaian implementasi R0 dicatat di riwayat revisi dan §15.3.
- ADR-001–003 masih berstatus Diusulkan; ADR-003 sudah menyebut format pesan invalidasi nyata.
- Uji lokal 2026-12-08: `pnpm test:integration` (cakupan + ambang) 394 lulus — data-service 111,
  management-api 80, policy 49, contracts 41, db 39, mock-source 25, worker 19, admin-cli 17,
  observability 13. `pnpm lint`, `typecheck`, `format:check`, `check:compose`, `check:apisix`,
  Spectral bersih.
- `./run.sh ci` apa adanya: 9 service healthy, E2E 22/22 lulus; pencabutan efektif 12 ms (SLO 60 s).

## Sedang dikerjakan

- Tidak ada. R0 menunggu tinjauan user, push, dan run pertama CI GitHub Actions.

## Berikutnya

1. Push branch dan buka PR oleh user; pantau run pertama CI GitHub Actions (belum pernah jalan;
   baru lolos actionlint). Job `static` menjalankan Spectral, oasdiff, prettier, oxlint.
2. PoC gateway ADR-001 (PoC-1 s.d. PoC-8) sebelum Gate 0; plugin Lua `apihub-problem` ikut dinilai.
3. `codegraph init` (keputusan user) setelah R0 stabil.
4. Utang R0 yang dicatat:
   - Image management-api/worker ±870 MB: CLI `prisma` ikut lewat peer `@prisma/client`.
   - Metrik SDD §11.1 yang belum diekspor: `apihub_authz_denied_total`, `apihub_quota_rejected_total`,
     `apihub_policy_propagation_seconds`, `apihub_jwks_refresh_total` (Data Service).
   - Rate limit Management API masih per instance di memori; `Idempotency-Key`, step-up MFA,
     provisioning Keycloak otomatis, expire-grants, reconcile, purge outbox → R1.
   - `prom-client` 15 *deprecated*: migrasi ke penerus sebelum R1.
   - `limit-req` gateway per IP butuh `real_ip` di belakang LB (TBD-04).

## Keputusan penting (rujuk SDD bila ada)

- Kalibrasi 2026-12-07: Tier 2, CodeGraph ya, ORM Prisma, mulai dari SDD + ADR lalu R0.
- Portal Next.js sebagai BFF (ADR-012); Keycloak instance sendiri, dua realm (ADR-011).
- Sumber publikasi belum diketahui: R0 pakai Mock Source data sintetis (ADR-014).
- Data Service tanpa koneksi PostgreSQL; kebijakan via snapshot Redis + `policy_generation` (ADR-003).
- Data Service memeriksa scope token sebelum membaca kebijakan (urutan sama dengan gateway, RT-06).
- Kuota per client di Data Service, bukan gateway (openid-connect APISIX tidak membuat consumer).
- Hostname data plane dan portal terpisah; health `/api/health` di setiap layanan (SDD §7.2).
- Port host: dev 1808x, demo 1818x, prod 1828x, ci 1838x; PostgreSQL/Valkey dev 15432/16379,
  ci 15433/16380; semua bind 127.0.0.1 kecuali gateway demo/prod (`APIHUB_GATEWAY_BIND`).
- Admin R0 lewat CLI *Device Authorization Grant*; client `apihub-e2e` hanya realm non-produksi.
- Job `migrate` satu-satunya service dengan `restart: "no"` (sekali jalan); lainnya `unless-stopped`.

## Keputusan menunggu user

- Client `apihub-admin-cli` memakai `use.refresh.tokens: false`: admin login ulang tiap token
  kedaluwarsa. Pilih: aktifkan refresh token, atau perpanjang umur token client itu.
- Volume Docker anonim sisa uji Fork C `efb7a4d8…` (dibuat 2026-12-07T17:47Z): hapus bila setuju.

## Jebakan yang diketahui

- `node ~/.claude/bin/project-init.js` tidak punya `--help`: argumen apa pun tetap menjalankan init.
- Prisma: pin `7.10.x` (dist-tag `latest` npm = 8.0.0-rc). Prisma 7 pakai `prisma.config.ts`.
- TypeScript ikut versi `@nestjs/cli` 12 (~6.0); jangan TypeScript 7.
- Keycloak 26.x: Admin REST API butuh scope + audience khusus (CVE-2026-19688) — atur di service account provisioner.
- Realm Keycloak hanya diimpor saat start pertama: ubah realm/rahasia → `reset` stack terkait.
- `migrate.sh` memanggil `npm run` di `packages/db`: skrip paket db tidak boleh memanggil `pnpm`.
- prom-client: gauge tanpa label selalu mengekspor nilai; pakai label bila seri harus bisa hilang
  (`absent()`). Label default `service` ditaruh setelah label metrik, kecuali di histogram (sebelum).
- Bash heredoc sangat panjang gagal di Windows: tulis konten ke berkas (Write) lalu jalankan perintah pendek.
- Membaca `node_modules`/lockfile lewat Bash ditolak izin: pakai Context7 atau `tsc` untuk cek API.
- Validasi Mermaid: `mermaid.parse()` via playwright-core + mermaid dari
  `~/.claude/skills-library/diagram-as-code/scripts/node_modules` (Chromium cache gstack).
