# Status Project

> Catatan serah-terima antar sesi Claude Code (dimuat otomatis lewat CLAUDE.md).
> Perbarui di akhir setiap unit kerja. Maksimal ±100 baris — riwayat lengkap ada di `git log`.

## Kondisi terkini

- Fase: R0 Walking Skeleton. PR #6 `feat/r0-walking-skeleton` → `main` (`github.com/harryputra/api_hub`,
  publik): CI hijau 10/10 job di 5d48de4, menunggu merge user. PR Dependabot #1/#2 ditutup.
- PoC ADR-001 selesai 2026-12-08 di branch lokal `feat/poc-gateway` (bercabang dari R0, belum
  di-push): 8/8 kriteria terpenuhi, 6 temuan T-1–T-6 (T-4 diperbaiki e104ba0). PoC-4 p95 0,98 ms,
  tetapi kedua run 15 menit tidak bersih (bug k6 diperbaiki; host sibuk). Hasil:
  `docs/poc/ADR-001-hasil-poc.md`; harness `pnpm poc:gateway` (stack `apihub-poc` 1848x).
- T-1 diperbaiki 2026-12-08 di branch lokal `fix/t1-jwks-stale-if-error` (dari `feat/poc-gateway`,
  belum di-push): paket baru `packages/jwks` (cache 10 menit, pembaruan di latar, *stale-if-error*,
  jeda 30 detik juga setelah gagal) dipakai Data Service dan Management API; metrik
  `apihub_jwks_refresh_total{outcome}` di kedua layanan; alert `JwksRefreshFailed`. Uji ulang PoC-7
  ujung ke ujung lulus 5/5 (stack `ci`, Keycloak mati 720 s, 1.442 request data + 145 Management API
  semua 200, termasuk 242 setelah set kunci basi): `pnpm poc:keycloak-outage`.
- Kode R0 lengkap: Data Service (API-01), Mock Source, Management API (API-26, API-30), Worker, CLI
  admin, paket contracts/policy/db/observability/jwks, Compose dev/demo/prod/ci, runner, CI GitHub Actions.
- `docs/SDD.md` v0.9.4: perbaikan T-1 (§5.1, §7.4, §9.4, §11.1, §11.5, §12.4, ADR-010).
- ADR-001–003 masih berstatus Diusulkan; ADR-001 menunggu pengesahan Gate 0.
- Uji lokal 2026-12-08: `pnpm test:integration` (cakupan + ambang) 394 lulus; lint, typecheck, format,
  `check:compose`, `check:apisix`, Spectral bersih. `./run.sh ci` dengan image T-1: E2E 22/22,
  pencabutan 15 ms (SLO 60 s).

## Sedang dikerjakan

- Tidak ada. PR #6 (R0) menunggu merge; `feat/poc-gateway` dan `fix/t1-jwks-stale-if-error` menunggu push.

## Berikutnya

1. User: merge PR #6 (merge commit), tutup PR Dependabot #3–#5, push `feat/poc-gateway` lalu
   `fix/t1-jwks-stale-if-error` (PR terpisah, base `feat/poc-gateway` atau `main` setelah PoC
   di-merge). Tanpa `gh`: status CI lewat `api.github.com/repos/harryputra/api_hub/actions/runs`.
2. Gate 0: hasil T-1 ujung ke ujung ada di `docs/poc/ADR-001-hasil-poc.md` §5 (syarat tersisa:
   branch T-1 di-merge sebelum pilot).
3. T-2: uji batas laju per IP sebelum autentikasi (`limit_req` NGINX lewat `config.yaml` atau LB)
   sebelum hostname data dibuka keluar kampus; alert laju request JWKS Keycloak (RT-13).
4. Runbook: RB-04 kunci bocor (hapus kunci + restart bergilir APISIX, T-3), deploy gateway bergilir
   dengan pemanasan (T-5), penantian token fungsional Keycloak di runner `ci`/`deploy` (T-6).
5. Ulang `pnpm poc:gateway --only 4` saat laptop tidak sibuk (atau di staging, butuh izin) untuk run
   15 menit bersih (LT-02). `codegraph init` (keputusan user) setelah R0 stabil.
6. Utang R0 yang dicatat:
   - Image management-api/worker ±870 MB: CLI `prisma` ikut lewat peer `@prisma/client`.
   - Metrik SDD §11.1 belum diekspor: `apihub_authz_denied_total`, `apihub_quota_rejected_total`,
     `apihub_policy_propagation_seconds`.
   - Rate limit Management API per instance di memori; `Idempotency-Key`, step-up MFA, provisioning
     Keycloak otomatis, expire-grants, reconcile, purge outbox → R1. `prom-client` 15 *deprecated*.
   - `limit-req` gateway per IP butuh `real_ip` di belakang LB (TBD-04). Override `effect@<3.22.1`
     dan `trustPolicyExclude: prisma@7.10.1` (`pnpm-workspace.yaml`): tinjau tiap naik Prisma.
   - Uji peka waktu gagal saat CPU penuh (lulus diulang): `publication-adapter`, rantai audit
     paralel (`maxWait` Prisma 2 s), migrasi `down.sql` (CLI prisma ±25 s, batas 30 s).

## Keputusan penting (rujuk SDD bila ada)

- Kalibrasi 2026-12-07: Tier 2, CodeGraph ya, ORM Prisma, mulai dari SDD + ADR lalu R0.
- Portal Next.js sebagai BFF (ADR-012); Keycloak instance sendiri, dua realm (ADR-011).
- Sumber publikasi belum diketahui: R0 pakai Mock Source data sintetis (ADR-014).
- Data Service tanpa koneksi PostgreSQL; kebijakan via snapshot Redis + `policy_generation` (ADR-003).
- Data Service memeriksa scope token sebelum membaca kebijakan (urutan sama dengan gateway, RT-06).
- Kuota per client di Data Service, bukan gateway (openid-connect APISIX tidak membuat consumer).
- Hostname data plane dan portal terpisah; health `/api/health` di setiap layanan (SDD §7.2).
- Port host: dev 1808x, demo 1818x, prod 1828x, ci 1838x, PoC 1848x; PostgreSQL/Valkey dev 15432/16379,
  ci 15433/16380; semua bind 127.0.0.1 kecuali gateway demo/prod (`APIHUB_GATEWAY_BIND`).
- Admin R0 lewat CLI *Device Authorization Grant*; client `apihub-e2e` hanya realm non-produksi.
- Job `migrate` satu-satunya service dengan `restart: "no"` (sekali jalan); lainnya `unless-stopped`.
- Rantai pasok: pnpm `minimumReleaseAge` 7 hari + `trustPolicy: no-downgrade` + `blockExoticSubdeps`;
  Dependabot `cooldown` 7 hari, tanpa mayor image infrastruktur; action GitHub dipatok SHA commit.

## Keputusan menunggu user

- Gate 0: sahkan ADR-001 (usul: Diterima; T-1 lulus ujung ke ujung, tinggal merge sebelum pilot;
  T-2 sebelum hostname data dibuka). Kong OSS tidak diuji: PoC terpisah atau cukup analitis opsi C?
- Client `apihub-admin-cli` memakai `use.refresh.tokens: false`: admin login ulang tiap token
  kedaluwarsa. Pilih: aktifkan refresh token, atau perpanjang umur token client itu.
- Volume Docker sisa: anonim Fork C `efb7a4d8…` (2026-12-07T17:47Z) dan `apihub-poc_pgdata`,
  `apihub-poc_valkeydata` (PoC-4 `--keep`): hapus bila setuju. Stack `apihub-ci` hidup (image T-1,
  2026-12-08): `./run.sh ci-down` bila tidak dipakai.
- Pengecualian `trustPolicy` untuk `prisma@7.10.1` (CLI terbit tanpa provenance, paket `@prisma/*`
  lain ber-provenance): setujui, atau turun ke Prisma 7.9.1 (versi terakhir ber-provenance).

## Jebakan yang diketahui

- Prisma: pin `7.10.x` (dist-tag `latest` npm = 8.0.0-rc). Prisma 7 pakai `prisma.config.ts`.
- TypeScript ikut versi `@nestjs/cli` 12 (~6.0); jangan TypeScript 7.
- Keycloak 26.x: Admin REST API butuh scope + audience khusus (CVE-2026-19688) — atur di service account provisioner.
- Realm Keycloak hanya diimpor saat start pertama: ubah realm/rahasia → `reset` stack terkait.
- `migrate.sh` memanggil `npm run` di `packages/db`: skrip paket db tidak boleh memanggil `pnpm`.
- prom-client: gauge tanpa label selalu mengekspor nilai; pakai label bila seri harus bisa hilang
  (`absent()`). Label default `service` ditaruh setelah label metrik, kecuali di histogram (sebelum).
- Bash heredoc sangat panjang gagal di Windows: tulis konten ke berkas (Write) lalu jalankan perintah pendek.
- Bash yang menyebut lockfile, `node_modules`, atau `.env.ci` ditolak izin: pakai Grep/Read/`tsc`.
- pnpm 10 + `minimumReleaseAge`: versi lockfile dan peer otomatis tidak turun sendiri
  (`ERR_PNPM_NO_MATURE_MATCHING_VERSION`): deklarasikan peer eksplisit lalu `pnpm update -r --depth Infinity`.
- APISIX: `openid-connect` (rewrite) menolak sebelum `limit-req` (access), global rule pun tidak
  menolong; cache kunci per `kid` 24 jam hanya kosong saat restart (bukan reload).
- Keycloak menjawab 503 ±28 s setelah start walau healthy (sekali >120 s saat host sibuk): tunggu token.
- `pnpm poc:gateway`: PoC-6 mengubah `infra/apisix/apisix.yaml` sementara (jangan commit saat jalan);
  PoC-4 peka beban host, tutup aplikasi berat dan stack lain sebelum run.
- Uji `poc:*` di laptop: Windows bisa *sleep* di tengah run; jalankan dari PowerShell setelah
  `SetThreadExecutionState(0x80000001)`. Harness: `spawnSync` di loop sampel → "other side closed".
- Validasi Mermaid: `mermaid.parse()` via playwright-core + mermaid dari
  `~/.claude/skills-library/diagram-as-code/scripts/node_modules` (Chromium cache gstack).
